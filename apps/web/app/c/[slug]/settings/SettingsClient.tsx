"use client";

import type {
  Community,
  CommunityNoticeStatus,
  CommunityNotificationSettings,
  CommunityOfficial,
  OfficerInvitation,
  OwnershipSuccessorCandidate,
  PendingOwnershipSuccession,
} from "@kolekto/db";
import { Banner, Button, CheckboxField, TextField } from "@kolekto/ui";
import { type ReactNode, useState, useTransition } from "react";
import { updateCommunityProfileAction } from "./actions.ts";
import type { ApproverChoice, ApproverPanelState } from "./approver-view.ts";
import { CommunityLogoUploader } from "./CommunityLogoUploader.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";
import type { ResignMode } from "./succession-view.ts";
import { TeamSection } from "./TeamSection.tsx";
import { WithdrawalApprovers } from "./WithdrawalApprovers.tsx";

interface Props {
  slug: string;
  community: Community;
  /** The team (app.community_officials); null when it could not be loaded. */
  officials: CommunityOfficial[] | null;
  teamError: string | null;
  invitations: OfficerInvitation[];
  /** What the caller may give or remove (app.my_assignable_permissions). */
  assignablePermissions: string[];
  canEditProfile: boolean;
  canInviteOfficers: boolean;
  /** Owners may also invite a co-owner. */
  canInviteOwners: boolean;
  canRemoveOwner: boolean;
  canAttestNotice: boolean;
  /** Null when the caller cannot see it or the database lacks the M13.3 migration. */
  noticeStatus: CommunityNoticeStatus | null;
  notificationSettings: CommunityNotificationSettings | null;
  currentUserId: string;
  myTitle: string | null;
  /** The caller holds an owner term (display only; the database enforces). */
  isOwner: boolean;
  /** Not an owner, but may decide second-approver replacement requests (display only). */
  mayDecideApproverChange: boolean;
  /** The second-approver section state; null when not loaded or not shown. */
  approvers: ApproverPanelState | null;
  approverError: string | null;
  /** Owner only: every current officer, as "Name — Office", for the notification contact. */
  contactChoices: ApproverChoice[];
  /** 20261212100000: the pending ownership hand-over (owners and the successor only). */
  succession: PendingOwnershipSuccession | null;
  /** The last owner's successor choices (empty otherwise). */
  successorCandidates: OwnershipSuccessorCandidate[];
  successionError: string | null;
  /** How an owner's own Resign works: directly, through a successor, or not while a hand-over waits. */
  ownerResignMode: ResignMode;
  /** The public page status (all officers) and switch (community.manage_public_page). */
  publicPage: ReactNode;
}

export function SettingsClient(props: Props) {
  const [tab, setTab] = useState<"profile" | "team" | "notifications">("profile");
  const tabs = props.noticeStatus ? (["profile", "team", "notifications"] as const) : (["profile", "team"] as const);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-extrabold leading-[1.1] tracking-[-0.035em] text-[var(--color-text)] sm:text-[34px]">Settings</h1>

      <div className="k-scroll-x flex gap-1 self-start overflow-x-auto rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] p-1">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={
              "inline-flex h-10 shrink-0 items-center rounded-[var(--radius-pill)] px-4 text-sm capitalize transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] " +
              (tab === t
                ? "bg-[var(--color-primary)] font-bold text-[var(--color-primary-fg)] shadow-[var(--shadow-sm)]"
                : "font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]")
            }
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "profile" && <ProfileTab {...props} />}
      {tab === "team" && <TeamTab {...props} />}
      {tab === "notifications" && props.noticeStatus && (
        <NotificationSettings
          slug={props.slug}
          communityId={props.community.id}
          communityName={props.community.name}
          status={props.noticeStatus}
          settings={props.notificationSettings}
          canAttest={props.canAttestNotice}
        />
      )}
    </div>
  );
}

function ProfileTab({ slug, community, canEditProfile, publicPage }: Props) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error?: string; ok?: boolean } | null>(null);
  const [phone, setPhone] = useState(community.contact_phone_e164 ?? "");
  const [whatsapp, setWhatsapp] = useState(community.contact_whatsapp_e164 ?? "");
  const [sameAsPhone, setSameAsPhone] = useState(
    community.contact_whatsapp_e164 !== null && community.contact_whatsapp_e164 === community.contact_phone_e164,
  );
  const published = community.public_page_published_at !== null;

  return (
    <div className="flex flex-col gap-8">
    {!community.is_personal && (
      <CommunityLogoUploader
        slug={slug}
        communityId={community.id}
        name={community.name}
        logoUrl={community.logo_url}
        canEdit={canEditProfile}
      />
    )}
    <form
      className="flex max-w-lg flex-col gap-4"
      action={(formData) =>
        startTransition(async () => {
          formData.set("communityId", community.id);
          setResult(await updateCommunityProfileAction(slug, formData));
        })
      }
    >
      <TextField label="Community name" name="name" defaultValue={community.name} required disabled={!canEditProfile} />
      <TextField label="Description" name="description" defaultValue={community.description ?? ""} disabled={!canEditProfile} />
      <div className="grid grid-cols-2 gap-4">
        <TextField label="State" name="locationState" defaultValue={community.location_state ?? ""} disabled={!canEditProfile} />
        <TextField label="City" name="locationCity" defaultValue={community.location_city ?? ""} disabled={!canEditProfile} />
      </div>
      <TextField label="Institution" name="institution" defaultValue={community.institution ?? ""} disabled={!canEditProfile} />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-sm font-semibold text-[var(--color-text)]">Community contact details</legend>
        <p className="text-sm text-[var(--color-text-muted)]">
          The community&rsquo;s own contacts, not anyone&rsquo;s personal details. All three appear on your public page and every public
          collection, and are required before the page can be published.
        </p>
        <TextField
          label="Contact email"
          name="contactEmail"
          type="email"
          defaultValue={community.contact_email ?? ""}
          required={published}
          disabled={!canEditProfile}
        />
        <TextField
          label="Contact phone"
          name="contactPhoneE164"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          hint="For example 0803 123 4567 or +234 803 123 4567"
          value={phone}
          onChange={(e) => {
            setPhone(e.currentTarget.value);
            if (sameAsPhone) setWhatsapp(e.currentTarget.value);
          }}
          required={published}
          disabled={!canEditProfile}
        />
        <CheckboxField
          label="WhatsApp uses the same number"
          checked={sameAsPhone}
          onChange={(e) => {
            const on = e.currentTarget.checked;
            setSameAsPhone(on);
            if (on) setWhatsapp(phone);
          }}
          disabled={!canEditProfile}
        />
        <TextField
          label="WhatsApp number"
          name="contactWhatsappE164"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          value={sameAsPhone ? phone : whatsapp}
          onChange={(e) => setWhatsapp(e.currentTarget.value)}
          readOnly={sameAsPhone}
          required={published}
          disabled={!canEditProfile}
        />
      </fieldset>
      <CheckboxField
        label="Show officers publicly"
        name="showOfficersPublicly"
        defaultChecked={community.show_officers_publicly}
        disabled={!canEditProfile}
      />
      {result?.error && <Banner tone="danger">{result.error}</Banner>}
      {result?.ok && <Banner tone="success">Saved.</Banner>}
      {canEditProfile && (
        <Button type="submit" loading={isPending} className="w-fit">
          Save changes
        </Button>
      )}
    </form>
      {publicPage && <div className="w-full max-w-2xl">{publicPage}</div>}
    </div>
  );
}

function TeamTab(props: Props) {
  const { slug, community, isOwner, mayDecideApproverChange } = props;
  return (
    <TeamSection
      slug={slug}
      communityId={community.id}
      officials={props.officials}
      teamError={props.teamError}
      invitations={props.invitations}
      assignable={props.assignablePermissions}
      canInviteOfficers={props.canInviteOfficers}
      canInviteOwners={props.canInviteOwners}
      canRemoveOwner={props.canRemoveOwner}
      isOwner={isOwner}
      communityName={community.name}
      succession={props.succession}
      successorCandidates={props.successorCandidates}
      successionError={props.successionError}
      ownerResignMode={props.ownerResignMode}
      approverSection={(openInvite) =>
        !community.is_personal && (isOwner || mayDecideApproverChange) ? (
          <WithdrawalApprovers
            slug={slug}
            communityId={community.id}
            mode={isOwner ? "owner" : "admin"}
            state={props.approvers}
            loadError={props.approverError}
            contactChoices={props.contactChoices}
            onInviteAdmin={() => openInvite(["withdrawal.second_approve"])}
          />
        ) : null
      }
    />
  );
}
