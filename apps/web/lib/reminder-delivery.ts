/**
 * reminder-delivery.ts — what an organiser is told about payment reminders
 * (20261204100100).
 *
 * The database reports where each member's reminder is as
 * app.payment_reminder_delivery_state: `queued`, `deferred[:code]`, `sent`,
 * `in_app[:code]`, `skipped:code` or `failed:code`. This file turns that into
 * words. The rule it exists to keep: nothing reads "sent" unless the email
 * provider accepted the email. Clicking "Send reminder" only queues.
 */

export type ReminderTone = "success" | "info" | "warning" | "danger";

/** Why an email was not sent, as an organiser would say it. Unknown codes fall back to a generic phrase. */
const SKIP_REASON: Record<string, string> = {
  already_paid: "already paid",
  opted_out: "opted out of reminders",
  community_notice_missing: "your community has not confirmed its member notice",
  no_recipient: "no email address",
  invalid_recipient_address: "email address not usable",
  unverified_account_email: "their account email is not confirmed",
  member_unavailable: "no longer on this collection",
  collection_not_reachable: "the collection is not open",
  category_not_on_channel: "reminder emails are switched off",
  channel_disabled: "reminder emails are switched off",
  suppressed: "their address bounced or complained before",
  address_suppressed: "their address bounced or complained before",
};

export function reminderSkipReason(code: string | null | undefined): string {
  if (!code) return "not sent";
  return SKIP_REASON[code] ?? code.replace(/_/g, " ");
}

/** One member's latest reminder, for a roster line. Null when there is no state to show. */
export function describeReminderState(state: string | null | undefined): { text: string; tone: ReminderTone } | null {
  if (!state) return null;
  const [kind, code] = state.split(":", 2) as [string, string | undefined];
  switch (kind) {
    case "queued":
      return { text: "email queued", tone: "info" };
    case "deferred":
      return code
        ? { text: "email waiting to retry after a temporary problem", tone: "warning" }
        : { text: "email waiting — sending limit reached", tone: "warning" };
    case "sent":
      return { text: "email sent", tone: "success" };
    case "in_app":
      return { text: code ? `in their Kolekto inbox; email not sent (${reminderSkipReason(code)})` : "in their Kolekto inbox", tone: "info" };
    case "skipped":
      return { text: `not sent — ${reminderSkipReason(code)}`, tone: "warning" };
    case "failed":
      return { text: "email failed — you can try again", tone: "danger" };
    default:
      return { text: state, tone: "info" };
  }
}

export interface ReminderBatchCounts {
  memberCount: number;
  queued: number;
  deferred: number;
  sent: number;
  inApp: number;
  skipped: number;
  failed: number;
  topSkipReason: string | null;
}

/** "7 reminders: 1 email sent, 1 waiting on a sending limit, …" — every count is what happened, none is assumed. */
export function summariseReminderBatch(b: ReminderBatchCounts): string {
  const parts = [
    b.sent && `${b.sent} email${b.sent === 1 ? "" : "s"} sent`,
    b.inApp && `${b.inApp} in their Kolekto inbox only`,
    b.queued && `${b.queued} queued`,
    b.deferred && `${b.deferred} waiting to send`,
    b.skipped && `${b.skipped} not sent${b.topSkipReason ? ` (mostly: ${reminderSkipReason(b.topSkipReason)})` : ""}`,
    b.failed && `${b.failed} failed`,
  ].filter(Boolean);
  const head = `${b.memberCount} reminder${b.memberCount === 1 ? "" : "s"}`;
  return parts.length ? `${head}: ${parts.join(", ")}.` : `${head}.`;
}

/** The tone a batch line deserves: danger if anything failed, warning if anything is stuck or skipped. */
export function reminderBatchTone(b: ReminderBatchCounts): ReminderTone {
  if (b.failed > 0) return "danger";
  if (b.deferred > 0 || b.skipped > 0) return "warning";
  if (b.queued > 0) return "info";
  return "success";
}

/** What the organiser is told right after clicking Send. Queued, never "sent". */
export function reminderSendFeedback(
  result: { queued: number; skipped: { paid: number; cooldown: number; unreachable: number; ineligible: number } },
  options: { paidLabel?: string; ineligibleLabel?: string; periodLabel?: string } = {},
): { tone: "success" | "info"; text: string } {
  const s = result.skipped;
  const notes = [
    s.paid && `${s.paid} ${options.paidLabel ?? "already paid"}`,
    s.cooldown && `${s.cooldown} reminded in the last 24 hours`,
    s.unreachable && `${s.unreachable} with no way to reach them`,
    s.ineligible && `${s.ineligible} ${options.ineligibleLabel ?? "no longer on this collection"}`,
  ].filter(Boolean);
  const period = options.periodLabel ? ` for ${options.periodLabel}` : "";
  const lead = result.queued
    ? `Reminder queued for ${result.queued} member${result.queued === 1 ? "" : "s"}${period}. Check below for when it is sent.`
    : "Nobody was reminded.";
  return { tone: result.queued ? "success" : "info", text: lead + (notes.length ? ` Not queued: ${notes.join(", ")}.` : "") };
}
