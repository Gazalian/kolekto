"use client";

import type { CommunityOfficial, OfficerInvitation, OwnershipSuccessorCandidate, PendingOwnershipSuccession } from "@kolekto/db";
import { Badge, Banner, Button, CheckboxField, Dialog, TextField } from "@kolekto/ui";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState, useTransition } from "react";
import { roleLabel } from "../../../../lib/community-display.ts";
import { accessSummary, groupPermissions, OFFICIAL_PERMISSION_GROUPS, permissionLabel } from "../../../../lib/official-permissions.ts";
import {
  createOfficialInvitationAction,
  createOwnerInvitationAction,
  endOfficerTermAction,
  revokeOfficerInvitationAction,
  setOfficialAccessAction,
} from "./actions.ts";
import { SuccessionBanner, SuccessionDialog } from "./OwnershipSuccession.tsx";
import type { ResignMode } from "./succession-view.ts";

/**
 * Settings → Team (20261208100100). Officials are people with an office or
 * title (a label only) and an explicit list of permissions. What this screen
 * enables is presentation: the database decides, at save and at acceptance,
 * whether the caller may give or remove each permission (owners: anything
 * grantable; an official who manages access: only the scope an owner set),
 * and refuses changes to one's own access or an owner's.
 */

const OWNER_ONLY = new Set(
  OFFICIAL_PERMISSION_GROUPS.flatMap((g) => g.permissions.filter((p) => p.ownerOnly).map((p) => p.key)),
);

export interface TeamSectionProps {
  slug: string;
  communityId: string;
  officials: CommunityOfficial[] | null;
  teamError: string | null;
  invitations: OfficerInvitation[];
  /** What the caller may give or remove (app.my_assignable_permissions). */
  assignable: string[];
  canInviteOfficers: boolean;
  canInviteOwners: boolean;
  canRemoveOwner: boolean;
  isOwner: boolean;
  communityName: string;
  /** 20261212100000: the pending ownership hand-over, for owners and the successor. */
  succession: PendingOwnershipSuccession | null;
  successorCandidates: OwnershipSuccessorCandidate[];
  successionError: string | null;
  ownerResignMode: ResignMode;
  /** Rendered between the team list and the invitations (the second-approver section). */
  approverSection: (openInvite: (preset: string[]) => void) => ReactNode;
}

export function TeamSection(props: TeamSectionProps) {
  const { slug, communityId, officials, teamError, invitations, assignable, canInviteOfficers, canInviteOwners, isOwner } = props;
  const [managing, setManaging] = useState<string | null>(null);
  const [invite, setInvite] = useState<{ open: boolean; preset: string[]; key: number }>({ open: false, preset: [], key: 0 });
  const openInvite = (preset: string[]) => setInvite((s) => ({ open: true, preset, key: s.key + 1 }));
  const target = officials?.find((o) => o.officerTermId === managing) ?? null;
  const [choosingSuccessor, setChoosingSuccessor] = useState(false);

  return (
    <div className="flex flex-col gap-8">
      {props.successionError && <Banner tone="danger">{props.successionError}</Banner>}
      {props.succession && <SuccessionBanner slug={slug} communityName={props.communityName} succession={props.succession} />}
      <section className="flex flex-col gap-3" aria-labelledby="officials-heading">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="officials-heading" className="text-sm font-semibold text-[var(--color-text)]">
              Officials
            </h2>
            <p className="text-sm text-[var(--color-text-muted)]">
              An office or title (for example Treasurer) is a label. What someone can do comes only from the permissions they were given.
            </p>
          </div>
          {canInviteOfficers && (
            <Button size="sm" variant="secondary" onClick={() => openInvite([])}>
              Invite an official
            </Button>
          )}
        </div>

        {teamError ? (
          <Banner tone="danger">{teamError}</Banner>
        ) : (
          <ul className="flex flex-col divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
            {(officials ?? []).map((o) => (
              <OfficialRow
                key={o.officerTermId}
                official={o}
                onOpen={() => setManaging(o.officerTermId)}
                slug={slug}
                canRemoveOwner={props.canRemoveOwner}
                ownerResignMode={props.ownerResignMode}
                onChooseSuccessor={() => setChoosingSuccessor(true)}
              />
            ))}
          </ul>
        )}
      </section>

      {props.approverSection(openInvite)}

      {canInviteOfficers && (
        <section className="flex flex-col gap-3" aria-labelledby="invitations-heading">
          <h2 id="invitations-heading" className="text-sm font-semibold text-[var(--color-text)]">
            Pending invitations
          </h2>
          {invitations.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">No pending invitations. Nobody receives any access until they accept.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--color-border)] rounded-[var(--radius-lg)] border border-[var(--color-border)]">
              {invitations.map((invitation) => (
                <InvitationRow key={invitation.id} slug={slug} invitation={invitation} />
              ))}
            </ul>
          )}
        </section>
      )}

      {isOwner && props.ownerResignMode === "succession" && (
        <SuccessionDialog
          open={choosingSuccessor}
          onClose={() => setChoosingSuccessor(false)}
          slug={slug}
          communityId={communityId}
          communityName={props.communityName}
          candidates={props.successorCandidates}
        />
      )}

      {target && (
        <ManageAccessDialog
          key={target.officerTermId}
          slug={slug}
          official={target}
          assignable={assignable}
          editorIsOwner={isOwner}
          onClose={() => setManaging(null)}
        />
      )}

      {canInviteOfficers && invite.open && (
        <InviteDialog
          key={invite.key}
          slug={slug}
          communityId={communityId}
          assignable={assignable}
          inviterIsOwner={isOwner}
          canInviteOwners={canInviteOwners}
          preset={invite.preset}
          onClose={() => setInvite((s) => ({ ...s, open: false }))}
        />
      )}
    </div>
  );
}

function OfficialRow({
  official: o,
  onOpen,
  slug,
  canRemoveOwner,
  ownerResignMode,
  onChooseSuccessor,
}: {
  official: CommunityOfficial;
  onOpen: () => void;
  slug: string;
  canRemoveOwner: boolean;
  ownerResignMode: ResignMode;
  onChooseSuccessor: () => void;
}) {
  const office = o.title ?? roleLabel(o.role);
  const canSeeAccess = o.permissions !== null;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--color-text)]">
          {o.fullName}
          {o.isSelf && <span className="ml-1 text-xs text-[var(--color-text-muted)]">(you)</span>}
        </p>
        <p className="text-xs text-[var(--color-text-muted)]">
          {office}
          {o.email && <> · {o.email}</>}
        </p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {o.isOwner && <Badge tone="info">Owner — full control</Badge>}
          {o.legacyRole && <Badge tone="neutral">{roleLabel(o.role)} (predefined role)</Badge>}
          {o.isSecondApprover && (
            <Badge tone={o.secondApproverEligible ? "success" : "warning"}>
              {o.secondApproverEligible ? "Second approver" : "Second approver — not eligible"}
            </Badge>
          )}
          <Badge tone="success">Active</Badge>
        </div>
        {canSeeAccess && !o.isOwner && <p className="mt-1 text-xs text-[var(--color-text-muted)]">{accessSummary(o.permissions)}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {canSeeAccess && !o.isOwner && (
          <Button size="sm" variant="secondary" onClick={onOpen}>
            {o.canManage ? "Manage access" : "View access"}
          </Button>
        )}
        {/* 20261212100000: the last owner resigns only by choosing a successor; nobody resigns while a hand-over waits. */}
        {o.isOwner && o.isSelf && ownerResignMode === "succession" ? (
          <button type="button" className="text-xs font-medium text-[var(--color-danger)] hover:underline" onClick={onChooseSuccessor}>
            Resign
          </button>
        ) : (
          o.isOwner && (o.isSelf ? ownerResignMode === "direct" : canRemoveOwner) && <RemoveButton slug={slug} official={o} />
        )}
      </div>
    </li>
  );
}

/** Owners are removed (or resign) here; officials are removed from their access dialog. */
function RemoveButton({ slug, official }: { slug: string; official: CommunityOfficial }) {
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return (
      <button type="button" className="text-xs font-medium text-[var(--color-danger)] hover:underline" onClick={() => setConfirming(true)}>
        {official.isSelf ? "Resign" : "Remove"}
      </button>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" onClick={() => setConfirming(false)} disabled={isPending}>
          Keep
        </Button>
        <Button
          size="sm"
          variant="danger"
          loading={isPending}
          onClick={() =>
            startTransition(async () => {
              const result = await endOfficerTermAction(slug, official.officerTermId, official.isSelf ? "Resigned" : "Removed by an owner");
              if (result.error) setError(result.error);
            })
          }
        >
          {official.isSelf ? "Confirm resignation" : "Confirm removal"}
        </Button>
      </div>
      {error && <p className="text-xs font-medium text-[var(--color-danger)]">{error}</p>}
    </div>
  );
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every((k) => s.has(k));
}

function ManageAccessDialog({
  slug,
  official,
  assignable,
  editorIsOwner,
  onClose,
}: {
  slug: string;
  official: CommunityOfficial;
  assignable: string[];
  editorIsOwner: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const editable = official.canManage;
  const mayAssign = useMemo(() => new Set(assignable), [assignable]);
  // What is saved now; replaced with the database's answer after a save.
  const [saved, setSaved] = useState({
    title: official.title ?? roleLabel(official.role),
    permissions: [...(official.permissions ?? [])].sort(),
    scope: [...(official.delegationScope ?? [])].sort(),
  });
  const [title, setTitle] = useState(saved.title);
  const [checked, setChecked] = useState<Set<string>>(new Set(saved.permissions));
  const [scope, setScope] = useState<Set<string>>(new Set(saved.scope));
  const [isPending, startTransition] = useTransition();
  const [result, setResult] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // An editor who is not an owner must leave untouched whatever is outside
  // their scope; an owner may drop predefined-role leftovers that can no
  // longer be given (e.g. unused permissions of the old admin role).
  const held = saved.permissions;
  const keepFixed = editorIsOwner ? [] : held.filter((k) => !mayAssign.has(k));
  const dropped = editorIsOwner && official.legacyRole ? held.filter((k) => !mayAssign.has(k)) : [];
  const nextPermissions = [...new Set([...[...checked].filter((k) => mayAssign.has(k)), ...keepFixed])].sort();
  const canDelegate = checked.has("officer.delegate");
  const nextScope = editorIsOwner && canDelegate ? [...scope].filter((k) => mayAssign.has(k) && !OWNER_ONLY.has(k)).sort() : [];
  const baseline = editorIsOwner ? held.filter((k) => mayAssign.has(k)) : held;
  const changed =
    title.trim() !== saved.title ||
    !sameSet(nextPermissions, baseline) ||
    (editorIsOwner && !sameSet(nextScope, canDelegate ? saved.scope : []));
  // A predefined role is moved onto explicit permissions only by saving, even unchanged.
  const converting = editorIsOwner && official.legacyRole && result?.tone !== "success";
  const dirty = changed || converting;
  const losesApproval = official.isSecondApprover && held.includes("withdrawal.second_approve") && !nextPermissions.includes("withdrawal.second_approve");

  const visibleKeys = editable ? [...new Set([...baseline, ...assignable])] : held;

  function save() {
    setResult(null);
    startTransition(async () => {
      const r = await setOfficialAccessAction(slug, {
        officerTermId: official.officerTermId,
        title: title.trim(),
        permissions: nextPermissions,
        delegationScope: editorIsOwner ? nextScope : undefined,
      });
      if (r.error) {
        // Nothing was saved: keep the edits on screen, the list unchanged.
        setResult({ tone: "danger", text: r.error });
        return;
      }
      setSaved({ title: title.trim(), permissions: nextPermissions, scope: nextScope });
      setResult({ tone: "success", text: "Saved. The new access applies immediately." });
      router.refresh();
    });
  }

  function remove() {
    setResult(null);
    startTransition(async () => {
      const r = await endOfficerTermAction(slug, official.officerTermId, "Access revoked");
      if (r.error) {
        setResult({ tone: "danger", text: r.error });
        setConfirmRemove(false);
        return;
      }
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={editable ? `Manage ${official.fullName}'s access` : `${official.fullName}'s access`}
      {...(official.legacyRole ? { description: `Currently on the predefined ${roleLabel(official.role)} role.` } : {})}
    >
      <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto pr-1">
        {official.legacyRole && editable && editorIsOwner && (
          <Banner tone="info">
            Saving moves {official.fullName} from the predefined {roleLabel(official.role)} role to exactly the permissions ticked below. Their
            history is kept.
            {dropped.length > 0 && <> These no longer exist as separate options and will not carry over: {dropped.map(permissionLabel).join(", ")}.</>}
          </Banner>
        )}

        <TextField
          label="Office or title"
          hint="A label shown to others. It does not give any access."
          value={title}
          onChange={(e) => setTitle(e.currentTarget.value)}
          disabled={!editable || isPending}
          maxLength={60}
        />

        <PermissionChecklist
          keys={visibleKeys}
          checked={checked}
          isEnabled={(k) => editable && mayAssign.has(k) && !isPending}
          onToggle={(k, on) =>
            setChecked((prev) => {
              const next = new Set(prev);
              if (on) next.add(k);
              else next.delete(k);
              return next;
            })
          }
        />

        {editable && editorIsOwner && canDelegate && (
          <fieldset className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] p-3">
            <legend className="px-1 text-sm font-semibold text-[var(--color-text)]">What they may hand on</legend>
            <p className="text-xs text-[var(--color-text-muted)]">
              They can give or remove only these, never to themselves or an owner. Starting withdrawals, second approval and managing access are
              never handed on.
            </p>
            <PermissionChecklist
              keys={assignable.filter((k) => !OWNER_ONLY.has(k))}
              checked={scope}
              compact
              isEnabled={() => !isPending}
              onToggle={(k, on) =>
                setScope((prev) => {
                  const next = new Set(prev);
                  if (on) next.add(k);
                  else next.delete(k);
                  return next;
                })
              }
            />
          </fieldset>
        )}

        {!editorIsOwner && editable && keepFixed.length > 0 && (
          <p className="text-xs text-[var(--color-text-muted)]">Greyed-out permissions are outside what you may manage and stay as they are.</p>
        )}

        {losesApproval && (
          <Banner tone="warning">
            {official.fullName} is the withdrawal second approver. Without this permission they stay designated but cannot approve until a
            replacement is requested and approved. Nobody is chosen automatically.
          </Banner>
        )}

        {result && <Banner tone={result.tone}>{result.text}</Banner>}

        {editable && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            {confirmRemove ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-[var(--color-text)]">Remove all of {official.fullName}&rsquo;s access?</span>
                <Button size="sm" variant="secondary" onClick={() => setConfirmRemove(false)} disabled={isPending}>
                  Keep
                </Button>
                <Button size="sm" variant="danger" loading={isPending} onClick={remove}>
                  Remove access
                </Button>
              </div>
            ) : (
              <button
                type="button"
                className="text-sm font-medium text-[var(--color-danger)] hover:underline"
                onClick={() => setConfirmRemove(true)}
                disabled={isPending}
              >
                Remove from team
              </button>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" onClick={onClose} disabled={isPending}>
                {dirty ? "Discard" : "Close"}
              </Button>
              <Button onClick={save} loading={isPending} disabled={!dirty || title.trim().length < 2}>
                {converting && !changed ? "Move to custom access" : "Save changes"}
              </Button>
            </div>
          </div>
        )}
        {editable && changed && !isPending && <p className="text-xs text-[var(--color-text-muted)]">Unsaved changes — nothing has changed yet.</p>}
      </div>
    </Dialog>
  );
}

function PermissionChecklist({
  keys,
  checked,
  isEnabled,
  onToggle,
  compact = false,
}: {
  keys: readonly string[];
  checked: ReadonlySet<string>;
  isEnabled: (key: string) => boolean;
  onToggle: (key: string, on: boolean) => void;
  compact?: boolean;
}) {
  const groups = groupPermissions(keys);
  if (groups.length === 0) return <p className="text-sm text-[var(--color-text-muted)]">No permissions available.</p>;
  return (
    <div className="flex flex-col gap-3">
      {groups.map(({ group, keys: groupKeys }) => (
        <fieldset key={group.id} className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">{group.title}</legend>
          {groupKeys.map((k) => {
            const option = group.permissions.find((p) => p.key === k);
            return (
              <CheckboxField
                key={k}
                label={option?.label ?? k}
                {...(!compact && option?.hint ? { hint: option.hint } : {})}
                checked={checked.has(k)}
                disabled={!isEnabled(k)}
                onChange={(e) => onToggle(k, e.currentTarget.checked)}
              />
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}

function InvitationRow({ slug, invitation }: { slug: string; invitation: OfficerInvitation }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const permissions = invitation.permissions ?? null;
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-[var(--color-text)]">
          {invitation.invitee_name ?? invitation.invitee_email ?? invitation.invitee_phone_e164}
        </p>
        <p className="text-xs text-[var(--color-text-muted)]">
          {invitation.role === "owner" ? "Co-owner — full control" : (invitation.title ?? roleLabel(invitation.role))}
          {invitation.invitee_email && invitation.invitee_name && <> · {invitation.invitee_email}</>}
        </p>
        {permissions && <p className="text-xs text-[var(--color-text-muted)]">On acceptance: {accessSummary(permissions)}</p>}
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
    </li>
  );
}

function InviteDialog({
  slug,
  communityId,
  assignable,
  inviterIsOwner,
  canInviteOwners,
  preset,
  onClose,
}: {
  slug: string;
  communityId: string;
  assignable: string[];
  inviterIsOwner: boolean;
  canInviteOwners: boolean;
  preset: string[];
  onClose: () => void;
}) {
  const mayAssign = new Set(assignable);
  const [step, setStep] = useState<"access" | "details" | "done">("access");
  const [kind, setKind] = useState<"official" | "owner">("official");
  const [checked, setChecked] = useState<Set<string>>(new Set(preset.filter((k) => mayAssign.has(k))));
  const [scope, setScope] = useState<Set<string>>(new Set());
  const [details, setDetails] = useState({ title: "", name: "", email: "", phone: "" });
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const canDelegate = checked.has("officer.delegate");

  function submit() {
    setError(null);
    startTransition(async () => {
      const result =
        kind === "owner"
          ? await createOwnerInvitationAction(slug, {
              communityId,
              title: details.title,
              inviteeName: details.name,
              inviteeEmail: details.email,
              inviteePhoneE164: details.phone,
            })
          : await createOfficialInvitationAction(slug, {
              communityId,
              title: details.title,
              permissions: [...checked],
              delegationScope: inviterIsOwner && canDelegate ? [...scope].filter((k) => !OWNER_ONLY.has(k)) : [],
              inviteeName: details.name,
              inviteeEmail: details.email,
              inviteePhoneE164: details.phone,
            });
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.token) {
        setLink(`${window.location.origin}/accept-invite?token=${result.token}`);
        setStep("done");
      }
    });
  }

  const toggle = (set: (fn: (s: Set<string>) => Set<string>) => void) => (k: string, on: boolean) =>
    set((prev) => {
      const next = new Set(prev);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  return (
    <Dialog open onClose={onClose} title={step === "done" ? "Invitation created" : step === "access" ? "Invite an official — access" : "Invite an official — details"}>
      {step === "done" && link ? (
        <div className="flex flex-col gap-3">
          <Banner tone="success">
            Invitation created. Share this link — it is shown only once. They get the chosen access only after they accept.
          </Banner>
          <TextField label="Invitation link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <div className="flex gap-2">
            <Button onClick={() => void navigator.clipboard.writeText(link)}>Copy link</Button>
            <Button variant="secondary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : step === "access" ? (
        <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto pr-1">
          {canInviteOwners && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-semibold text-[var(--color-text)]">Who are you inviting?</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="kind" checked={kind === "official"} onChange={() => setKind("official")} className="mt-0.5" />
                <span>
                  An official
                  <span className="block text-xs text-[var(--color-text-muted)]">Choose exactly what they can do.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="kind" checked={kind === "owner"} onChange={() => setKind("owner")} className="mt-0.5" />
                <span>
                  A co-owner
                  <span className="block text-xs text-[var(--color-text-muted)]">Full control of the community, including money and officials.</span>
                </span>
              </label>
            </fieldset>
          )}
          {kind === "official" && (
            <>
              <p className="text-sm text-[var(--color-text-muted)]">Tick what this person may do. You can change it any time after they accept.</p>
              {assignable.length === 0 ? (
                <Banner tone="info">
                  You have not been allowed to hand on any permissions. You can still invite someone with no access; an owner can add access later.
                </Banner>
              ) : (
                <>
                  <PermissionChecklist keys={assignable} checked={checked} isEnabled={() => true} onToggle={toggle(setChecked)} />
                  {!inviterIsOwner && (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Only the permissions an owner allowed you to hand on are listed. Withdrawals, second approval and managing access can be given only by an owner.
                    </p>
                  )}
                </>
              )}
              {inviterIsOwner && canDelegate && (
                <fieldset className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] p-3">
                  <legend className="px-1 text-sm font-semibold text-[var(--color-text)]">What they may hand on</legend>
                  <PermissionChecklist
                    keys={assignable.filter((k) => !OWNER_ONLY.has(k))}
                    checked={scope}
                    compact
                    isEnabled={() => true}
                    onToggle={toggle(setScope)}
                  />
                </fieldset>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => setStep("details")}>Next</Button>
          </div>
        </div>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <TextField
            label="Full name"
            required
            value={details.name}
            onChange={(e) => setDetails({ ...details, name: e.currentTarget.value })}
            autoComplete="off"
          />
          <TextField
            label="Email"
            type="email"
            value={details.email}
            onChange={(e) => setDetails({ ...details, email: e.currentTarget.value })}
            autoComplete="off"
          />
          <TextField
            label="Phone"
            type="tel"
            placeholder="+2348012345678"
            hint="An email or a phone number is needed."
            value={details.phone}
            onChange={(e) => setDetails({ ...details, phone: e.currentTarget.value })}
            autoComplete="off"
          />
          <TextField
            label="Office or title"
            required={kind === "official"}
            hint="For example Financial Secretary. A label only — it gives no access."
            value={details.title}
            maxLength={60}
            onChange={(e) => setDetails({ ...details, title: e.currentTarget.value })}
          />
          {kind === "official" && (
            <p className="text-xs text-[var(--color-text-muted)]">On acceptance: {accessSummary([...checked])}</p>
          )}
          {error && <Banner tone="danger">{error}</Banner>}
          <div className="flex justify-between gap-2">
            <Button variant="secondary" type="button" onClick={() => setStep("access")} disabled={isPending}>
              Back
            </Button>
            <Button type="submit" loading={isPending}>
              Create invitation
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
