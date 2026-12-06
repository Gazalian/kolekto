/**
 * The permissions an official can be given (20261208100100), grouped for the
 * invite and manage-access screens. This is a DISPLAY catalogue: the database
 * (public.permissions.delegable, app.permissions_assignable_by) decides what
 * may actually be given, by whom, and re-checks at save and at acceptance.
 *
 * Every key here exists in public.permissions and is checked by a live
 * feature. A key the database offers but this list does not know is still
 * shown, under "Other", so nothing is silently hidden.
 */

export interface PermissionOption {
  key: string;
  label: string;
  hint?: string;
  /** Only an owner may give it (mirrors public.permissions.owner_grant_only). */
  ownerOnly?: boolean;
}

export interface PermissionGroup {
  id: string;
  title: string;
  permissions: PermissionOption[];
}

export const OFFICIAL_PERMISSION_GROUPS: readonly PermissionGroup[] = [
  {
    id: "collections",
    title: "Collections",
    permissions: [
      { key: "collection.draft", label: "Create and edit draft collections" },
      { key: "collection.publish", label: "Publish, pause and close collections" },
      { key: "collection.share", label: "Share collection links, QR codes and payment details" },
      { key: "collection.change_amount", label: "Change an amount or target after the first payment" },
      { key: "collection.configure_codes", label: "Set a collection's contributor reference format" },
      { key: "attendance.check_in", label: "Check people in at a collection's event" },
    ],
  },
  {
    id: "financial",
    title: "Money and withdrawals",
    permissions: [
      { key: "transaction.view", label: "View transactions and contributions" },
      { key: "balance.view", label: "View balances and withdrawals" },
      { key: "contribution.acknowledge", label: "Mark contributions as seen and recorded" },
      {
        key: "withdrawal.request",
        label: "Start withdrawals",
        hint: "Every withdrawal still needs approval by another person before money moves.",
        ownerOnly: true,
      },
      {
        key: "withdrawal.second_approve",
        label: "Can be chosen as the withdrawal second approver",
        hint: "Only one person is the second approver at a time; giving this does not make them the approver.",
        ownerOnly: true,
      },
    ],
  },
  {
    id: "contributors",
    title: "Members and contributors",
    permissions: [
      { key: "member.create", label: "Add, import or invite members" },
      { key: "member.edit", label: "Edit member records" },
      { key: "member.view_contact", label: "See members' phone numbers and email addresses" },
      { key: "member.archive", label: "Archive members, keeping their history" },
      { key: "member.suspend", label: "Suspend and reinstate members" },
      { key: "member.export", label: "Export members' personal data" },
      { key: "group.manage", label: "Create groups and move members between them" },
      { key: "obligation.assign", label: "Choose who is expected to pay" },
      { key: "obligation.exempt", label: "Exempt a member or waive part of a balance" },
      { key: "invite.create", label: "Create member invite links" },
      { key: "invite.approve", label: "Approve or reject people who joined by link" },
      { key: "membership.issue_ids", label: "Issue, replace and revoke membership IDs" },
      { key: "membership.configure_ids", label: "Set the membership ID format" },
    ],
  },
  {
    id: "community",
    title: "Community",
    permissions: [
      { key: "community.view_dashboard", label: "See the community dashboard and its figures" },
      { key: "community.edit_profile", label: "Edit the community's name, picture, description and contacts" },
      { key: "community.manage_public_page", label: "Publish or unpublish the public community page" },
      { key: "audit.view", label: "View the audit log" },
    ],
  },
  {
    id: "access",
    title: "Officials and access",
    permissions: [
      { key: "officer.invite", label: "Invite officials", hint: "They can give only what they themselves may hand on." },
      {
        key: "officer.delegate",
        label: "Manage officials' access",
        hint: "Limited to the permissions you choose below. They can never change their own access or an owner's.",
        ownerOnly: true,
      },
    ],
  },
  {
    id: "notifications",
    title: "Notifications",
    permissions: [
      { key: "reminder.send", label: "Send payment reminders" },
      { key: "communication.attest_notice", label: "Turn member emails on or off and choose which are sent" },
      { key: "notification.view_delivery_log", label: "See the email delivery log (addresses masked)" },
    ],
  },
];

const BY_KEY = new Map(OFFICIAL_PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => [p.key, p] as const)));

export function permissionLabel(key: string): string {
  return BY_KEY.get(key)?.label ?? key;
}

/**
 * Groups the given keys for display; unknown keys land in "Other" so a
 * permission the database holds is never hidden from the person managing it.
 */
export function groupPermissions(keys: readonly string[]): { group: PermissionGroup; keys: string[] }[] {
  const wanted = new Set(keys);
  const out: { group: PermissionGroup; keys: string[] }[] = [];
  for (const group of OFFICIAL_PERMISSION_GROUPS) {
    const present = group.permissions.map((p) => p.key).filter((k) => wanted.has(k));
    if (present.length > 0) out.push({ group, keys: present });
    for (const k of present) wanted.delete(k);
  }
  if (wanted.size > 0) {
    const rest = [...wanted].sort();
    out.push({ group: { id: "other", title: "Other", permissions: rest.map((key) => ({ key, label: key })) }, keys: rest });
  }
  return out;
}

/** "Collections (2), Money and withdrawals (1)" — a one-line access summary. */
export function accessSummary(keys: readonly string[] | null): string {
  if (keys === null) return "";
  if (keys.length === 0) return "No access yet";
  return groupPermissions(keys)
    .map(({ group, keys: k }) => `${group.title} (${k.length})`)
    .join(" · ");
}
