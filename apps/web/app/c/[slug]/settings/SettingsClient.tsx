"use client";

import type { Community, CommunityNoticeStatus, OfficerInvitation, OfficerRole, OfficerTerm } from "@kolekto/db";
import { OFFICER_ROLES } from "@kolekto/validation";
import { Banner, Button, CheckboxField, Dialog, SelectField, TextField } from "@kolekto/ui";
import { type ReactNode, useState, useTransition } from "react";
import {
  attestCommunityNoticeAction,
  createOfficerInvitationAction,
  endOfficerTermAction,
  revokeCommunityNoticeAction,
  revokeOfficerInvitationAction,
  updateCommunityProfileAction,
} from "./actions.ts";
import type { ApproverChoice, ApproverPanelState } from "./approver-view.ts";
import { CommunityLogoUploader } from "./CommunityLogoUploader.tsx";
import { WithdrawalApprovers } from "./WithdrawalApprovers.tsx";
import { StatusBadge } from "../../../../components/StatusBadge.tsx";

interface OfficerTermWithUser extends OfficerTerm {
  users: { full_name: string } | null;
}

interface Props {
  slug: string;
  community: Community;
  officers: OfficerTermWithUser[];
  invitations: OfficerInvitation[];
  canEditProfile: boolean;
  canInviteOfficers: boolean;
  canRemoveOwner: boolean;
  canAttestNotice: boolean;
  /** Null when the caller cannot see it or the database lacks the M13.3 migration. */
  noticeStatus: CommunityNoticeStatus | null;
  currentUserId: string;
  /** The caller holds an owner term (display only; the database enforces). */
  isOwner: boolean;
  /** The caller holds an admin term and no owner term (display only). */
  isAdmin: boolean;
  /** Owners and admins: the second-approver section's state; null when not loaded. */
  approvers: ApproverPanelState | null;
  /** Owner only: every current officer, as "Name — Office", for the notification contact. */
  contactChoices: ApproverChoice[];
  /** Owner only: the public page switch, shown in the Profile tab. */
  publicPage: ReactNode;
  /** Owner only: extra officer permissions, shown in the Team tab. */
  officerPermissions: ReactNode;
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
        <NotificationsTab slug={props.slug} community={props.community} status={props.noticeStatus} canAttest={props.canAttestNotice} />
      )}
    </div>
  );
}

/**
 * Community communication notice (draft community-notice-v1 wording from the
 * M13.3 R3 report; pending legal review). Until an owner/admin confirms it,
 * collection announcements, updates and reminders are not emailed to members.
 */
function NotificationsTab({
  slug,
  community,
  status,
  canAttest,
}: {
  slug: string;
  community: Community;
  status: CommunityNoticeStatus;
  canAttest: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error?: string; ok?: boolean } | null>(null);
  const name = community.name;

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-[var(--color-text)]">Member email notifications</h2>
        <StatusBadge domain="toggle" value={status.attested ? "on" : "off"} />
      </div>

      <p className="text-sm text-[var(--color-text-muted)]">
        Members are emailed (no Kolekto account needed) when you publish a collection with “notify members”, announce changes, or send a
        reminder. Before any of that goes out, an owner or admin must confirm members have been told the following:
      </p>

      <blockquote className="rounded-[var(--radius-lg)] border border-[var(--color-border)] p-4 text-sm text-[var(--color-text)]">
        <p className="font-medium">How {name} uses your contact details on Kolekto.</p>
        <p className="mt-2">
          {name} keeps a member list on Kolekto to run its collections and activities. Kolekto sends messages on {name}’s behalf to the email
          address on your member record: confirmations of your membership, notices about collections and their changes, and reminders that a
          collection is open or closing. You do not need a Kolekto account. To stop these messages, ask {name}’s organisers;
          confirmations about your own membership and payments still reach you. Kolekto will not message you on WhatsApp or SMS, or send
          marketing, unless you agree yourself. Questions or corrections: contact {name}’s organisers.
        </p>
      </blockquote>

      {status.recordedAt && (
        <p className="text-xs text-[var(--color-text-muted)]">
          Last {status.latestAction === "revoke" ? "withdrawn" : "confirmed"}
          {status.recordedByName ? ` by ${status.recordedByName}` : ""} on {new Date(status.recordedAt).toLocaleString("en-NG")}.
        </p>
      )}

      {result?.error && <Banner tone="danger">{result.error}</Banner>}

      {canAttest ? (
        status.attested ? (
          <Button
            variant="secondary"
            className="w-fit"
            loading={isPending}
            onClick={() => startTransition(async () => setResult(await revokeCommunityNoticeAction(slug, community.id)))}
          >
            Stop member emails
          </Button>
        ) : (
          <Button
            className="w-fit"
            loading={isPending}
            onClick={() => startTransition(async () => setResult(await attestCommunityNoticeAction(slug, community.id)))}
          >
            Members have been told — turn on member emails
          </Button>
        )
      ) : (
        <p className="text-sm text-[var(--color-text-muted)]">Only an owner or admin can change this.</p>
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

function TeamTab({
  slug,
  community,
  officers,
  invitations,
  canInviteOfficers,
  canRemoveOwner,
  currentUserId,
  isOwner,
  isAdmin,
  approvers,
  contactChoices,
  officerPermissions,
}: Props) {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<OfficerRole | "">("");

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-[var(--color-text)]">Officers</h2>
        <div className="flex flex-col divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
          {officers.map((officer) => (
            <OfficerRow
              key={officer.id}
              slug={slug}
              officer={officer}
              canRemove={officer.user_id === currentUserId || (officer.role === "owner" ? canRemoveOwner : canInviteOfficers)}
              isSelf={officer.user_id === currentUserId}
            />
          ))}
        </div>
      </section>

      {!community.is_personal && (isOwner || isAdmin) && (
        <WithdrawalApprovers
          slug={slug}
          communityId={community.id}
          mode={isOwner ? "owner" : "admin"}
          state={approvers}
          contactChoices={contactChoices}
          onInviteAdmin={() => {
            setInviteRole("admin");
            setInviteOpen(true);
          }}
        />
      )}

      {officerPermissions}

      {canInviteOfficers && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--color-text)]">Pending invitations</h2>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setInviteRole("");
                setInviteOpen(true);
              }}
            >
              Invite officer
            </Button>
          </div>
          {invitations.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">No pending invitations.</p>
          ) : (
            <div className="flex flex-col divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
              {invitations.map((invitation) => (
                <InvitationRow key={invitation.id} slug={slug} invitation={invitation} />
              ))}
            </div>
          )}
        </section>
      )}

      {canInviteOfficers && (
        <InviteOfficerDialog
          key={inviteRole}
          open={inviteOpen}
          onClose={() => setInviteOpen(false)}
          slug={slug}
          communityId={community.id}
          defaultRole={inviteRole}
        />
      )}
    </div>
  );
}

function OfficerRow({
  slug,
  officer,
  canRemove,
  isSelf,
}: {
  slug: string;
  officer: OfficerTermWithUser;
  canRemove: boolean;
  isSelf: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div>
        <p className="text-sm font-medium text-[var(--color-text)]">
          {officer.users?.full_name ?? officer.actor_name_snapshot}
          {isSelf && <span className="ml-1 text-xs text-[var(--color-text-muted)]">(you)</span>}
        </p>
        <p className="text-xs capitalize text-[var(--color-text-muted)]">{officer.title ?? officer.role}</p>
        {error && <p className="text-xs font-medium text-[var(--color-danger)]">{error}</p>}
      </div>
      {canRemove && (
        <button
          type="button"
          disabled={isPending}
          className="text-xs font-medium text-[var(--color-danger)] hover:underline"
          onClick={() =>
            startTransition(async () => {
              const result = await endOfficerTermAction(slug, officer.id, isSelf ? "Resigned" : "Removed by an officer");
              if (result.error) setError(result.error);
            })
          }
        >
          {isSelf ? "Resign" : "Remove"}
        </button>
      )}
    </div>
  );
}

function InvitationRow({ slug, invitation }: { slug: string; invitation: OfficerInvitation }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div>
        <p className="text-sm font-medium text-[var(--color-text)]">{invitation.invitee_name ?? invitation.invitee_email ?? invitation.invitee_phone_e164}</p>
        <p className="text-xs capitalize text-[var(--color-text-muted)]">{invitation.role}</p>
        {error && <p className="text-xs font-medium text-[var(--color-danger)]">{error}</p>}
      </div>
      <button
        type="button"
        disabled={isPending}
        className="text-xs font-medium text-[var(--color-danger)] hover:underline"
        onClick={() =>
          startTransition(async () => {
            const result = await revokeOfficerInvitationAction(slug, invitation.id);
            if (result.error) setError(result.error);
          })
        }
      >
        Revoke
      </button>
    </div>
  );
}

function InviteOfficerDialog({
  open,
  onClose,
  slug,
  communityId,
  defaultRole = "",
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  communityId: string;
  defaultRole?: OfficerRole | "";
}) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  return (
    <Dialog open={open} onClose={() => { setLink(null); onClose(); }} title="Invite an officer">
      {link ? (
        <div className="flex flex-col gap-3">
          <Banner tone="success">Invitation created. Share this link — it is shown only once.</Banner>
          <TextField label="Invitation link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <Button onClick={() => void navigator.clipboard.writeText(link)}>Copy link</Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          action={(formData) =>
            startTransition(async () => {
              const result = await createOfficerInvitationAction(slug, communityId, formData);
              if (result.error) setError(result.error);
              else if (result.token) {
                setError(null);
                setLink(`${window.location.origin}/accept-invite?token=${result.token}`);
              }
            })
          }
        >
          <SelectField label="Role" name="role" required defaultValue={defaultRole}>
            <option value="" disabled>
              Choose a role
            </option>
            {OFFICER_ROLES.filter((r) => r !== "owner").map((role: OfficerRole) => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </SelectField>
          <TextField label="Title" name="title" hint="e.g. Financial Secretary. Optional." />
          <TextField label="Name" name="inviteeName" />
          <TextField label="Email" name="inviteeEmail" type="email" />
          <TextField label="Phone" name="inviteePhoneE164" placeholder="+2348012345678" />
          {error && <Banner tone="danger">{error}</Banner>}
          <Button type="submit" loading={isPending}>
            Create invitation
          </Button>
        </form>
      )}
    </Dialog>
  );
}
