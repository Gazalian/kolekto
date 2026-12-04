/**
 * recurring.ts — typed callers for recurring collections (20261202100000):
 * the periods of a plan, who has paid each one, one member's history, period
 * reminders and changing a plan's terms for future periods.
 *
 * Every call runs as the signed-in officer (`withCallerContext`); the
 * database checks transaction.view (reads), reminder.send (reminders) and
 * collection.draft / collection.publish (plan terms). Nothing here computes a
 * status or an amount: states are derived in SQL from payment records, kobo
 * arrives as decimal text and is handed on as `bigint`, dates as Lagos
 * calendar dates (`YYYY-MM-DD`).
 */

import type { TransactionSql } from "postgres";
import { type CallerContext, runWrite, withCallerContext } from "./client.ts";

function call<T>(caller: CallerContext, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return runWrite(() => withCallerContext(caller, fn));
}

const iso = (value: Date | null): string | null => (value ? value.toISOString() : null);

/**
 * Where one member stands for one period, derived from records only.
 *   paid        a verified payment settled it
 *   processing  a checkout is in progress
 *   review      money was seen but is parked for review
 *   due         started, not yet past its due date + grace
 *   overdue     past its due date + grace, unpaid
 *   not_yet_due the period has not started
 *   exempt / waived  nothing is expected
 */
export type PeriodState = "paid" | "processing" | "review" | "due" | "overdue" | "not_yet_due" | "exempt" | "waived";
export type PeriodPhase = "previous" | "current" | "upcoming";

export interface RecurringPeriod {
  cycleKey: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  dueOn: string;
  overdueAfter: string;
  /** False for a period still to come that has not been opened yet. */
  opened: boolean;
  phase: PeriodPhase;
  expectedCount: number;
  paidCount: number;
  dueCount: number;
  overdueCount: number;
  pendingCount: number;
  exemptCount: number;
  expectedKobo: bigint;
  collectedKobo: bigint;
  outstandingKobo: bigint;
}

export async function listRecurringPeriods(caller: CallerContext, collectionId: string): Promise<RecurringPeriod[]> {
  const rows = await call(caller, (tx) =>
    tx<{
      cycle_key: string;
      label: string;
      period_start: string;
      period_end: string;
      due_on: string;
      overdue_after: string;
      opened: boolean;
      phase: PeriodPhase;
      expected_count: number;
      paid_count: number;
      due_count: number;
      overdue_count: number;
      pending_count: number;
      exempt_count: number;
      expected_kobo: string;
      collected_kobo: string;
      outstanding_kobo: string;
    }[]>`
      select cycle_key, label, period_start::text, period_end::text, due_on::text, overdue_after::text, opened, phase,
             expected_count, paid_count, due_count, overdue_count, pending_count, exempt_count,
             expected_kobo::text, collected_kobo::text, outstanding_kobo::text
      from app.recurring_period_overview(${collectionId})
    `,
  );
  return rows.map((r) => ({
    cycleKey: r.cycle_key,
    label: r.label,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    dueOn: r.due_on,
    overdueAfter: r.overdue_after,
    opened: r.opened,
    phase: r.phase,
    expectedCount: r.expected_count,
    paidCount: r.paid_count,
    dueCount: r.due_count,
    overdueCount: r.overdue_count,
    pendingCount: r.pending_count,
    exemptCount: r.exempt_count,
    expectedKobo: BigInt(r.expected_kobo),
    collectedKobo: BigInt(r.collected_kobo),
    outstandingKobo: BigInt(r.outstanding_kobo),
  }));
}

export type PeriodRosterFilter = "all" | "paid" | "unpaid" | "overdue" | "pending" | "exempt" | "missed_2";
export type PeriodReminderBlock = "nothing_owed" | "member_unavailable" | "opted_out" | "no_contact" | "cooldown";

export interface PeriodRosterRow {
  memberId: string;
  fullName: string;
  memberCode: string | null;
  obligationId: string;
  expectedKobo: bigint;
  paidKobo: bigint;
  state: PeriodState;
  paidAt: string | null;
  lastAttemptFailed: boolean;
  /** Periods this member is overdue on, across the plan. */
  missedCount: number;
  /** Periods due or overdue, and their total, across the plan. */
  outstandingCount: number;
  outstandingKobo: bigint;
  lastRemindedAt: string | null;
  canRemind: boolean;
  blockedReason: PeriodReminderBlock | null;
}

export async function listRecurringPeriodRoster(
  caller: CallerContext,
  input: {
    collectionId: string;
    cycleKey: string;
    filter: PeriodRosterFilter;
    search?: string | undefined;
    limit: number;
    offset: number;
  },
): Promise<{ rows: PeriodRosterRow[]; total: number }> {
  const rows = await call(caller, (tx) =>
    tx<{
      member_id: string;
      full_name: string;
      member_code: string | null;
      obligation_id: string;
      expected_kobo: string;
      paid_kobo: string;
      state: PeriodState;
      paid_at: Date | null;
      last_attempt_failed: boolean;
      missed_count: number;
      outstanding_count: number;
      outstanding_kobo: string;
      last_reminded_at: Date | null;
      can_remind: boolean;
      blocked_reason: PeriodReminderBlock | null;
      total_count: string;
    }[]>`
      select member_id, full_name, member_code, obligation_id, expected_kobo::text, paid_kobo::text, state, paid_at,
             last_attempt_failed, missed_count, outstanding_count, outstanding_kobo::text, last_reminded_at,
             can_remind, blocked_reason, total_count::text
      from app.recurring_period_roster(
        ${input.collectionId}, ${input.cycleKey}, ${input.filter}, ${input.search ?? null}, ${input.limit}, ${input.offset}
      )
    `,
  );
  return {
    rows: rows.map((r) => ({
      memberId: r.member_id,
      fullName: r.full_name,
      memberCode: r.member_code,
      obligationId: r.obligation_id,
      expectedKobo: BigInt(r.expected_kobo),
      paidKobo: BigInt(r.paid_kobo),
      state: r.state,
      paidAt: iso(r.paid_at),
      lastAttemptFailed: r.last_attempt_failed,
      missedCount: r.missed_count,
      outstandingCount: r.outstanding_count,
      outstandingKobo: BigInt(r.outstanding_kobo),
      lastRemindedAt: iso(r.last_reminded_at),
      canRemind: r.can_remind,
      blockedReason: r.blocked_reason,
    })),
    total: rows[0] ? Number(rows[0].total_count) : 0, // invariant-allow: total_count is a row count, not money
  };
}

export interface MemberPeriodHistoryRow {
  cycleKey: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  dueOn: string;
  overdueAfter: string;
  /** False when the member was not asked for this period (joined later, or not on the list). */
  included: boolean;
  expectedKobo: bigint;
  paidKobo: bigint;
  state: PeriodState | "not_included";
  paidAt: string | null;
  paymentReference: string | null;
}

export async function getRecurringMemberHistory(
  caller: CallerContext,
  input: { collectionId: string; memberId: string },
): Promise<MemberPeriodHistoryRow[]> {
  const rows = await call(caller, (tx) =>
    tx<{
      cycle_key: string;
      label: string;
      period_start: string;
      period_end: string;
      due_on: string;
      overdue_after: string;
      included: boolean;
      expected_kobo: string;
      paid_kobo: string;
      state: PeriodState | "not_included";
      paid_at: Date | null;
      payment_reference: string | null;
    }[]>`
      select cycle_key, label, period_start::text, period_end::text, due_on::text, overdue_after::text, included,
             expected_kobo::text, paid_kobo::text, state, paid_at, payment_reference
      from app.recurring_member_history(${input.collectionId}, ${input.memberId})
    `,
  );
  return rows.map((r) => ({
    cycleKey: r.cycle_key,
    label: r.label,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    dueOn: r.due_on,
    overdueAfter: r.overdue_after,
    included: r.included,
    expectedKobo: BigInt(r.expected_kobo),
    paidKobo: BigInt(r.paid_kobo),
    state: r.state,
    paidAt: iso(r.paid_at),
    paymentReference: r.payment_reference,
  }));
}

export interface SendRecurringRemindersResult {
  batchId: string | null;
  sentCount: number;
  /** Nothing due or overdue any more (for the named period). */
  skippedPaid: number;
  skippedCooldown: number;
  skippedIneligible: number;
  skippedUnreachable: number;
  reused: boolean;
}

export async function sendRecurringPaymentReminders(
  caller: CallerContext,
  input: { collectionId: string; memberIds: readonly string[]; cycleKey: string | null; idempotencyKey: string },
): Promise<SendRecurringRemindersResult> {
  const [r] = await call(caller, (tx) =>
    tx<{
      batch_id: string | null;
      sent_count: number;
      skipped_paid: number;
      skipped_cooldown: number;
      skipped_ineligible: number;
      skipped_unreachable: number;
      reused: boolean;
    }[]>`
      select * from app.send_recurring_payment_reminders(
        ${input.collectionId}, ${[...input.memberIds]}::uuid[], ${input.cycleKey}, ${input.idempotencyKey}
      )
    `,
  );
  if (!r) throw new Error("send_recurring_payment_reminders returned no row");
  return {
    batchId: r.batch_id,
    sentCount: r.sent_count,
    skippedPaid: r.skipped_paid,
    skippedCooldown: r.skipped_cooldown,
    skippedIneligible: r.skipped_ineligible,
    skippedUnreachable: r.skipped_unreachable,
    reused: r.reused,
  };
}

/**
 * A plan's terms. Applies to periods not opened yet; opened periods keep
 * their amount, due date and grace. `amountKobo` only after publishing (a
 * draft's amount is part of its details); null leaves it unchanged.
 */
export async function updateRecurringPlan(
  caller: CallerContext,
  input: {
    collectionId: string;
    amountKobo: bigint | null;
    dueAfterDays: number;
    graceDays: number;
    endsOn: string | null;
    periodCount: number | null;
  },
): Promise<void> {
  await call(caller, (tx) =>
    tx`
      select app.update_recurring_plan(
        ${input.collectionId}, ${input.amountKobo === null ? null : input.amountKobo.toString()}::bigint,
        ${input.dueAfterDays}::smallint, ${input.graceDays}::smallint,
        ${input.endsOn}::date, ${input.periodCount}::smallint
      )
    `,
  );
}

// ── Amount changes need a second approver (20261203100000) ──────────────────

export type AmountChangeStatus = "pending" | "approved" | "rejected" | "cancelled";

export interface AmountChangeRequest {
  requestId: string;
  status: AmountChangeStatus;
  currentAmountKobo: bigint;
  proposedAmountKobo: bigint;
  reason: string | null;
  requestedByName: string | null;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  /** The first period an approved amount applies to. */
  appliesFromCycleKey: string | null;
  requestedByMe: boolean;
  /** Pending, the caller holds collection.change_amount, and did not ask. */
  canDecide: boolean;
}

export async function listAmountChangeRequests(caller: CallerContext, collectionId: string): Promise<AmountChangeRequest[]> {
  const rows = await call(caller, (tx) =>
    tx<{
      request_id: string;
      status: AmountChangeStatus;
      current_amount_kobo: string;
      proposed_amount_kobo: string;
      reason: string | null;
      requested_by_name: string | null;
      requested_at: Date;
      decided_by_name: string | null;
      decided_at: Date | null;
      decision_note: string | null;
      applies_from_cycle_key: string | null;
      requested_by_me: boolean;
      can_decide: boolean;
    }[]>`
      select request_id, status, current_amount_kobo::text, proposed_amount_kobo::text, reason, requested_by_name,
             requested_at, decided_by_name, decided_at, decision_note, applies_from_cycle_key, requested_by_me, can_decide
      from app.list_collection_amount_changes(${collectionId})
    `,
  );
  return rows.map((r) => ({
    requestId: r.request_id,
    status: r.status,
    currentAmountKobo: BigInt(r.current_amount_kobo),
    proposedAmountKobo: BigInt(r.proposed_amount_kobo),
    reason: r.reason,
    requestedByName: r.requested_by_name,
    requestedAt: r.requested_at.toISOString(),
    decidedByName: r.decided_by_name,
    decidedAt: iso(r.decided_at),
    decisionNote: r.decision_note,
    appliesFromCycleKey: r.applies_from_cycle_key,
    requestedByMe: r.requested_by_me,
    canDecide: r.can_decide,
  }));
}

/** Ask for a published plan's amount to change. Nothing changes until another officer approves. */
export async function requestAmountChange(
  caller: CallerContext,
  input: { collectionId: string; amountKobo: bigint; reason: string | null },
): Promise<string> {
  const [row] = await call(caller, (tx) =>
    tx<{ id: string }[]>`
      select app.request_collection_amount_change(
        ${input.collectionId}, ${input.amountKobo.toString()}::bigint, ${input.reason}
      ) as id
    `,
  );
  if (!row) throw new Error("request_collection_amount_change returned no row");
  return row.id;
}

/** Approve or reject someone else's request. Returns the outcome the database recorded. */
export async function decideAmountChange(
  caller: CallerContext,
  input: { requestId: string; approve: boolean; note: string | null },
): Promise<"approved" | "rejected"> {
  const [row] = await call(caller, (tx) =>
    tx<{ outcome: "approved" | "rejected" }[]>`
      select app.decide_collection_amount_change(${input.requestId}, ${input.approve}, ${input.note}) as outcome
    `,
  );
  if (!row) throw new Error("decide_collection_amount_change returned no row");
  return row.outcome;
}

/** The requester withdraws their own pending request. */
export async function cancelAmountChange(caller: CallerContext, requestId: string): Promise<void> {
  await call(caller, (tx) => tx`select app.cancel_collection_amount_change(${requestId})`);
}
