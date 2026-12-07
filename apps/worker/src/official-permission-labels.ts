/**
 * Plain-language names for the permissions an official can be given
 * (20261208100100), for the "your access changed" email (20261209100000).
 *
 * The web app has the same list for its screens (apps/web/lib/
 * official-permissions.ts). Both are checked against the migration's
 * grantable list by tests, so neither can drift from what the database allows.
 * A key not listed here (a predefined-role permission no feature uses) is never
 * named in an email; it is counted instead.
 */
export const OFFICIAL_PERMISSION_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "collection.draft": "Create and edit draft collections",
  "collection.publish": "Publish, pause and close collections",
  "collection.share": "Share collection links, QR codes and payment details",
  "collection.change_amount": "Change an amount or target after the first payment",
  "collection.configure_codes": "Set a collection's contributor reference format",
  "attendance.check_in": "Check people in at a collection's event",
  "transaction.view": "View transactions and contributions",
  "balance.view": "View balances and withdrawals",
  "contribution.acknowledge": "Mark contributions as seen and recorded",
  "withdrawal.request": "Start withdrawals",
  "withdrawal.second_approve": "Can be chosen as the withdrawal second approver",
  "member.create": "Add, import or invite members",
  "member.edit": "Edit member records",
  "member.view_contact": "See members' phone numbers and email addresses",
  "member.archive": "Archive members, keeping their history",
  "member.suspend": "Suspend and reinstate members",
  "member.export": "Export members' personal data",
  "group.manage": "Create groups and move members between them",
  "obligation.assign": "Choose who is expected to pay",
  "obligation.exempt": "Exempt a member or waive part of a balance",
  "invite.create": "Create member invite links",
  "invite.approve": "Approve or reject people who joined by link",
  "membership.issue_ids": "Issue, replace and revoke membership IDs",
  "membership.configure_ids": "Set the membership ID format",
  "community.view_dashboard": "See the community dashboard and its figures",
  "community.edit_profile": "Edit the community's name, picture, description and contacts",
  "community.manage_public_page": "Publish or unpublish the public community page",
  "audit.view": "View the audit log",
  "officer.invite": "Invite officials",
  "officer.delegate": "Manage officials' access",
  "reminder.send": "Send payment reminders",
  "communication.attest_notice": "Turn member emails on or off and choose which are sent",
  "notification.view_delivery_log": "See the email delivery log (addresses masked)",
});

/** Names for the listed keys, in the order given, and how many keys had no name. */
export function labelPermissions(keys: readonly string[]): { labels: string[]; unnamed: number } {
  const labels: string[] = [];
  let unnamed = 0;
  for (const k of keys) {
    const label = OFFICIAL_PERMISSION_LABELS[k];
    if (label) labels.push(label);
    else unnamed += 1;
  }
  return { labels, unnamed };
}
