/**
 * status-display.ts — the ONE place a status becomes words, a tone and an icon.
 *
 * Brand guide section 6 (and the Brand Book "Status" slide). Every status in
 * the product maps to { label, tone, icon } here, and every badge renders it
 * through <StatusBadge>. Before this file the same status was labelled in up
 * to nine places and sometimes disagreed (D7, D8).
 *
 * Tones mean the same thing everywhere:
 *   success  emerald       money came in, or a thing is done and good
 *   warning  burnt orange  pending: waiting on a person or on time
 *   info     blue          being checked (Kolekto, the organiser, the bank)
 *   danger   red           failed, overdue, needs action now
 *   neutral  stone         not started, ended, archived, cancelled
 * Gold is not a status: it is the "goal reached" moment only.
 *
 * Labels are sentence case and never a raw database value. A value this file
 * does not know falls back to a readable version of itself with a neutral
 * tone, so a new database status never renders as "pending_approval".
 *
 * Presentation only and client-safe: no database or server imports.
 */
import type { BadgeTone } from "@kolekto/ui";
import {
  AlertTriangle,
  Archive,
  Ban,
  BadgeCheck,
  CalendarClock,
  CheckCircle2,
  CircleDot,
  CircleSlash,
  Clock,
  Hourglass,
  Link2Off,
  Lock,
  LogIn,
  LogOut,
  type LucideIcon,
  MinusCircle,
  PauseCircle,
  PencilLine,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";

export interface StatusView {
  label: string;
  tone: BadgeTone;
  icon: LucideIcon;
}

const v = (label: string, tone: BadgeTone, icon: LucideIcon): StatusView => ({ label, tone, icon });

export const STATUS_MAPS = {
  /** payments.status */
  payment: {
    successful: v("Received", "success", CheckCircle2),
    pending: v("Pending", "warning", Clock),
    under_review: v("Being checked", "info", Search),
    failed: v("Failed", "danger", XCircle),
  },
  /** withdrawals.status */
  withdrawal: {
    requested: v("Awaiting approval", "warning", Clock),
    approved: v("Processing", "info", Hourglass),
    processing: v("Processing", "info", Hourglass),
    paid: v("Paid out", "success", CheckCircle2),
    failed: v("Failed — returned to balance", "danger", XCircle),
    reversed: v("Reversed — returned to balance", "danger", AlertTriangle),
    rejected: v("Rejected", "neutral", MinusCircle),
    cancelled: v("Cancelled", "neutral", MinusCircle),
  },
  /** withdrawals.stage (the two-approval flow) */
  withdrawalStage: {
    awaiting_member_verification: v("Waiting for the requester's code", "warning", Clock),
    awaiting_owner_approval: v("Waiting for administrator review", "warning", Clock),
    ready_for_transfer: v("Approved — queued for transfer", "info", Hourglass),
  },
  /** collections.status */
  collection: {
    draft: v("Draft", "neutral", PencilLine),
    scheduled: v("Scheduled", "info", CalendarClock),
    active: v("Open", "success", CircleDot),
    paused: v("Paused", "warning", PauseCircle),
    closed: v("Closed", "neutral", Lock),
    suspended: v("Suspended", "danger", Ban),
    archived: v("Archived", "neutral", Archive),
  },
  /** member obligations (who has paid) */
  obligation: {
    paid: v("Paid", "success", CheckCircle2),
    in_installments: v("Paying in installments", "info", Hourglass),
    unpaid: v("Not yet paid", "warning", Clock),
    overdue: v("Overdue", "danger", AlertTriangle),
    exempt: v("Exempt", "neutral", MinusCircle),
    cancelled: v("Cancelled", "neutral", MinusCircle),
  },
  /** reminders panel: same tones as obligations; its short label is kept */
  reminder: {
    paid: v("Paid", "success", CheckCircle2),
    exempt: v("Exempt", "neutral", MinusCircle),
    unpaid: v("Not paid", "warning", Clock),
  },
  /** members.status */
  member: {
    active: v("Active", "success", UserCheck),
    invited: v("Invited", "info", UserPlus),
    pending_approval: v("Waiting for approval", "warning", Clock),
    unclaimed: v("Not yet joined", "neutral", CircleSlash),
    suspended: v("Suspended", "danger", Ban),
    archived: v("Archived", "neutral", Archive),
    merged: v("Merged", "neutral", Users),
  },
  /** communities.verification_status */
  communityVerification: {
    verified: v("Verified", "success", BadgeCheck),
    pending: v("In review", "info", Search),
    rejected: v("Not approved", "danger", XCircle),
    expired: v("Verification lapsed", "warning", Clock),
    none: v("Not verified", "neutral", CircleSlash),
  },
  /** communities.status */
  community: {
    active: v("Active", "success", CircleDot),
    archived: v("Archived", "neutral", Archive),
    restricted: v("Restricted", "warning", AlertTriangle),
    suspended: v("Suspended", "danger", Ban),
  },
  /** users.identity_level */
  identity: {
    identity_verified: v("Identity verified", "success", BadgeCheck),
    contact_verified: v("Email confirmed", "info", CheckCircle2),
    none: v("Not verified", "neutral", CircleSlash),
  },
  /** personal verification check state */
  personalCheck: {
    waiting: v("In review", "info", Search),
    locked: v("Not available yet", "neutral", Lock),
  },
  /** bank (payout) account status */
  bankAccount: {
    verified: v("Verified", "success", BadgeCheck),
    needs_review: v("Being reviewed", "info", Search),
    rejected: v("Not accepted", "danger", XCircle),
  },
  /** member invite links */
  inviteLink: {
    active: v("Active", "success", CircleDot),
    expired: v("Expired", "neutral", Clock),
    exhausted: v("Used up", "neutral", MinusCircle),
    used_up: v("Used up", "neutral", MinusCircle),
    revoked: v("Revoked", "neutral", Link2Off),
  },
  /** event check-in */
  checkIn: {
    inside: v("Inside", "success", LogIn),
    left: v("Left", "neutral", LogOut),
    not_arrived: v("Not arrived", "neutral", CircleSlash),
  },
  /**
   * One member, one period of a recurring plan (20261202100000). States come
   * from app.recurring_obligation_states; "failed" is the UI's name for an
   * unpaid period whose last checkout failed.
   */
  period: {
    paid: v("Paid", "success", CheckCircle2),
    due: v("Due", "warning", Clock),
    overdue: v("Overdue", "danger", AlertTriangle),
    not_yet_due: v("Not yet due", "neutral", CalendarClock),
    processing: v("Payment in progress", "info", Hourglass),
    review: v("Being checked", "info", Search),
    failed: v("Payment failed", "danger", XCircle),
    exempt: v("Exempt", "neutral", MinusCircle),
    waived: v("Waived", "neutral", MinusCircle),
    not_included: v("Not included", "neutral", CircleSlash),
  },
  /** withdrawal approvers */
  approver: {
    active: v("Active", "success", ShieldCheck),
    not_eligible: v("Not eligible", "danger", XCircle),
  },
  /** on/off settings */
  toggle: {
    on: v("On", "success", CheckCircle2),
    off: v("Off", "neutral", MinusCircle),
  },
  /** community roles */
  role: {
    owner: v("Owner", "neutral", ShieldCheck),
    admin: v("Admin", "neutral", ShieldCheck),
    treasurer: v("Treasurer", "neutral", ShieldCheck),
    collector: v("Collector", "neutral", Users),
    viewer: v("Viewer", "neutral", Users),
    official: v("Official", "neutral", ShieldCheck),
  },
} as const satisfies Record<string, Record<string, StatusView>>;

export type StatusDomain = keyof typeof STATUS_MAPS;

/** "pending_approval" → "Pending approval": never print a raw database value. */
export function humanize(value: string): string {
  const s = value.replace(/[_-]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : "Unknown";
}

/** The view for one status. Unknown values degrade to a readable, neutral badge. */
export function statusView(domain: StatusDomain, value: string | null | undefined): StatusView {
  const map = STATUS_MAPS[domain] as Record<string, StatusView>;
  const key = value ?? "";
  return map[key] ?? v(humanize(key), "neutral", CircleDot);
}

/** Withdrawal badge: the two-approval stage wins until the transfer is queued. */
export function withdrawalView(stage: string | null | undefined, status: string): StatusView {
  const stageMap = STATUS_MAPS.withdrawalStage as Record<string, StatusView>;
  return (stage && stageMap[stage]) || statusView("withdrawal", status);
}
