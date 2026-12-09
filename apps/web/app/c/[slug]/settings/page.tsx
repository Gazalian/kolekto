import {
  DatabaseError,
  getCommunityNoticeStatus,
  getCommunityNotificationSettings,
  getGovernanceContact,
  getPendingOwnershipSuccession,
  listApproverChangeRequests,
  listCommunityOfficials,
  listOwnershipSuccessorCandidates,
  listWithdrawalApproverCandidates,
  listWithdrawalApproverHistory,
  myAssignablePermissions,
  type Community,
  type CommunityNoticeStatus,
  type CommunityNotificationSettings,
  type CommunityOfficial,
  type OfficerInvitation,
  type OwnershipSuccessorCandidate,
  type PendingOwnershipSuccession,
} from "@kolekto/db";
import { notFound } from "next/navigation";
import { requireCallerContext } from "../../../../lib/caller.ts";
import { getCommunityAccess, hasPermission } from "../../../../lib/permissions.ts";
import { createClient } from "../../../../lib/supabase/server.ts";
import { approverPanelState, officeLabel, personWithOffice, type ApproverChoice, type ApproverPanelState } from "./approver-view.ts";
import { PublicPageControl } from "./PublicPageControl.tsx";
import { SettingsClient } from "./SettingsClient.tsx";
import { resignMode, type ResignMode } from "./succession-view.ts";

export const metadata = { title: "Settings" };

/**
 * A read that failed because the database lacks a function this page calls
 * (Postgres 42883 undefined_function / 42P01 undefined_table) means a
 * migration has not been applied to this database — say so plainly instead
 * of a generic "could not be loaded", which hid exactly that on local dev.
 */
function loadFailure(section: string, error: unknown): string {
  const sqlState = error instanceof DatabaseError ? error.sqlState : (error as { code?: string } | null)?.code;
  console.error(`[settings] ${section} could not be loaded`, sqlState ?? "", error instanceof Error ? error.message : error);
  if (sqlState === "42883" || sqlState === "42P01") {
    return `The ${section} could not be loaded because this database is missing a required update (migration). Apply the latest migrations, then reload.`;
  }
  return `The ${section} could not be loaded. Reload the page to try again.`;
}

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createClient();
  // See comment on the community overview page: `.single()` crashed the
  // server when the caller had no row visible (SEC-18) or the session had
  // just expired. `maybeSingle` + `notFound` returns a 404 there instead.
  const { data: community } = await supabase.from("communities").select("*").eq("slug", slug).maybeSingle();
  if (!community) notFound();
  const c = community as Community;

  const access = await getCommunityAccess(c.id);
  const canAttestNotice = hasPermission(access, "communication.attest_notice");
  const canSeeNotice = canAttestNotice || hasPermission(access, "collection.publish");
  const canInviteOfficers = hasPermission(access, "officer.invite");
  const canDelegate = hasPermission(access, "officer.delegate");
  const caller = await requireCallerContext();
  const currentUserId = caller.userId ?? "";

  // The team list and what the caller may give come from the database
  // (app.community_officials, app.my_assignable_permissions); every save is
  // re-checked there. Nothing below grants authority.
  let officials: CommunityOfficial[] | null = null;
  let teamError: string | null = null;
  let assignable: string[] = [];
  const [officialsResult, assignableResult, invitationsResult, noticeStatus, notificationSettings] = await Promise.all([
    listCommunityOfficials(caller, c.id).then(
      (rows) => ({ rows }),
      (error: unknown) => ({ error }),
    ),
    !c.is_personal && (canInviteOfficers || canDelegate)
      ? myAssignablePermissions(caller, c.id).catch((error: unknown) => {
          console.error("[settings] assignable permissions could not be loaded", error instanceof Error ? error.message : error);
          return [] as string[];
        })
      : Promise.resolve([] as string[]),
    canInviteOfficers
      ? supabase.from("officer_invitations").select("*").eq("community_id", c.id).eq("status", "sent").order("created_at")
      : Promise.resolve({ data: [] as OfficerInvitation[] }),
    canSeeNotice ? getCommunityNoticeStatus(caller, c.id).catch(() => null) : Promise.resolve<CommunityNoticeStatus | null>(null),
    canSeeNotice
      ? getCommunityNotificationSettings(caller, c.id).catch((error: unknown) => {
          loadFailure("email settings", error);
          return null;
        })
      : Promise.resolve<CommunityNotificationSettings | null>(null),
  ]);
  if ("rows" in officialsResult) officials = officialsResult.rows;
  else teamError = loadFailure("team list", officialsResult.error);
  assignable = assignableResult;

  const me = officials?.find((o) => o.isSelf) ?? null;
  const isOwner = access?.role === "owner";
  // Replacement requests are decided by a different owner, a legacy admin, or
  // an official who manages access (app.may_decide_approver_change).
  const mayDecide = !isOwner && (access?.role === "admin" || canDelegate);

  let approvers: ApproverPanelState | null = null;
  let approverError: string | null = null;
  if (!c.is_personal && (isOwner || mayDecide)) {
    try {
      const [history, candidates, contact, requests] = await Promise.all([
        isOwner ? listWithdrawalApproverHistory(caller, c.id) : Promise.resolve([]),
        isOwner ? listWithdrawalApproverCandidates(caller, c.id) : Promise.resolve([]),
        getGovernanceContact(caller, c.id),
        listApproverChangeRequests(caller, c.id),
      ]);
      approvers = approverPanelState({ history, candidates, contact, requests, viewerUserId: currentUserId, candidatesLoaded: isOwner });
    } catch (error) {
      // Session 39 swallowed this, so a missing migration looked like a blank
      // "could not be loaded" with no cause anywhere. Log it and say why.
      approverError = loadFailure("second-approver details", error);
    }
  }

  // 20261212100000: ownership hand-over. The pending one is shown to owners
  // and to the nominated successor (the database decides who sees it); the
  // last owner's Resign becomes "choose your successor", fed by the
  // database's candidate list (verified current officials only).
  let succession: PendingOwnershipSuccession | null = null;
  let successorCandidates: OwnershipSuccessorCandidate[] = [];
  let successionError: string | null = null;
  let ownerResignMode: ResignMode = "direct";
  if (!c.is_personal && officials) {
    try {
      succession = await getPendingOwnershipSuccession(caller, c.id);
    } catch (error) {
      successionError = loadFailure("ownership hand-over", error);
    }
    ownerResignMode = resignMode({
      activeOwnerCount: officials.filter((o) => o.isOwner).length,
      hasPendingSuccession: succession !== null,
    });
    if (isOwner && ownerResignMode === "succession" && successionError === null) {
      try {
        successorCandidates = await listOwnershipSuccessorCandidates(caller, c.id);
      } catch (error) {
        successionError = loadFailure("successor list", error);
      }
    }
  }

  // Any current officer may be the notification contact; one entry per person.
  const contactChoices: ApproverChoice[] = isOwner
    ? (officials ?? [])
        .map((o) => ({ userId: o.userId, label: personWithOffice(o.fullName, officeLabel(o.title, o.role)) }))
        .sort((a, b) => a.label.localeCompare(b.label))
    : [];

  const publicPage = !c.is_personal ? (
    <PublicPageControl
      slug={slug}
      communityId={c.id}
      published={c.public_page_published_at !== null}
      missingContacts={missingPublicContacts(c)}
      verified={c.verification_status === "verified"}
      canManage={hasPermission(access, "community.manage_public_page")}
    />
  ) : null;

  return (
    <SettingsClient
      slug={slug}
      community={c}
      officials={officials}
      teamError={teamError}
      invitations={(invitationsResult.data ?? []) as OfficerInvitation[]}
      assignablePermissions={assignable}
      canEditProfile={hasPermission(access, "community.edit_profile")}
      canInviteOfficers={canInviteOfficers}
      canInviteOwners={isOwner}
      canRemoveOwner={hasPermission(access, "officer.remove_owner")}
      canAttestNotice={canAttestNotice}
      noticeStatus={noticeStatus}
      notificationSettings={notificationSettings}
      currentUserId={currentUserId}
      myTitle={me?.title ?? null}
      isOwner={isOwner}
      mayDecideApproverChange={mayDecide}
      approvers={approvers}
      approverError={approverError}
      contactChoices={contactChoices}
      succession={succession}
      successorCandidates={successorCandidates}
      successionError={successionError}
      ownerResignMode={ownerResignMode}
      publicPage={publicPage}
    />
  );
}

/** 20261207100000: the contact details a public page needs before it can be published. */
function missingPublicContacts(c: Community): string[] {
  const missing: string[] = [];
  if (!c.contact_email) missing.push("email");
  if (!c.contact_phone_e164) missing.push("phone");
  if (!c.contact_whatsapp_e164) missing.push("WhatsApp number");
  return missing;
}
