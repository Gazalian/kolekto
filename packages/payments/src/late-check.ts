/**
 * late-check.ts — asks the provider again about payment attempts Kolekto has
 * already closed (20261205100000).
 *
 * An attempt is closed (`expired`, or `failed` on an abandoned/failed answer)
 * on the evidence of that moment, but the contributor can still finish the
 * same Paystack checkout afterwards. Paystack's webhook and the callback page
 * normally record that success; if both are lost, this re-check is what finds
 * it. For about 72 hours after an attempt closed, it asks Paystack — with the
 * attempt's ORIGINAL reference — on a bounded backoff the database decides
 * (15 min doubling, capped at 8 h, plus one look ~5 min before the window
 * ends):
 *
 *   succeeded              → recordAndCapture: T1 records it (failed/expired →
 *                            captured), T2 settles the attempt's OWN obligation,
 *                            or parks it as needs_review (already paid,
 *                            mismatch…). The same path as a webhook; exactly once.
 *   unrecognised           → recordAndCapture: T1 parks it as needs_review
 *   failed / abandoned     → nothing written: still no money (looked at again)
 *   pending                → nothing written (looked at again)
 *   not found / no answer / refused / error → nothing written (looked at again)
 *
 * On the attempt's last look, an outcome that still leaves the question open
 * (pending, not found, no answer, refused, error) is recorded once in
 * payment_reconciliation_exceptions for an operator (payment-review.ts).
 * Nothing here marks anything paid on its own judgement: only the provider's
 * own statement, through T1/T2.
 */

import {
  claimPaymentAttemptsForLateCheck,
  DatabaseError,
  type LateCheckAttempt,
  recordPaymentReconciliationException,
} from "@kolekto/db";

import { type PaymentContext, recordAndCapture } from "./orchestrator.ts";

/** How long after closing an attempt the provider is still asked about it. */
export const LATE_CHECK_WINDOW_HOURS = 72;
export const DEFAULT_LATE_CHECK_LIMIT = 50;

export type LateCheckOutcome =
  /** The provider confirmed a success and T2 settled it. */
  | "completed"
  /** The provider's statement was recorded and parked for a person (already paid, mismatch, reversal…). */
  | "needs_review"
  /** The provider says failed/abandoned: still no money. */
  | "still_unpaid"
  | "still_pending"
  | "not_found"
  | "provider_unavailable"
  | "error";

/** Outcomes that leave the question open when no later look will happen. */
const UNRESOLVED: ReadonlySet<LateCheckOutcome> = new Set(["still_pending", "not_found", "provider_unavailable", "error"]);

export interface LateCheckReport {
  examined: number;
  outcomes: {
    reference: string;
    outcome: LateCheckOutcome;
    code?: string;
    final?: true;
    /** The final look left it open and it is now recorded for an operator. */
    exceptionRecorded?: true;
  }[];
}

/** One closed attempt: ask the provider by its original reference and apply the answer through T1/T2 only. */
export async function lateCheckPaymentAttempt(
  ctx: PaymentContext,
  attempt: Pick<LateCheckAttempt, "reference">,
): Promise<{ outcome: LateCheckOutcome; code?: string }> {
  try {
    const verified = await ctx.provider.verify(attempt.reference);
    if (verified.outcome === "not_found") return { outcome: "not_found" };
    if (verified.outcome === "unknown") return { outcome: "provider_unavailable" };
    if (verified.outcome === "refused") return { outcome: "error", code: "verify_refused" };

    const status = verified.value.status;
    if (status === "pending") return { outcome: "still_pending" };
    if (status === "failed" || status === "abandoned") return { outcome: "still_unpaid" };

    // succeeded or unrecognised: the provider's own statement goes
    // through T1 (and T2 on a success), exactly as a webhook's would.
    const result = await recordAndCapture(ctx.db, verified.value);
    switch (result.outcome) {
      case "completed":
        return { outcome: "completed" };
      case "needs_review":
        return { outcome: "needs_review", ...(result.reason ? { code: result.reason } : {}) };
      case "failed":
        return { outcome: "still_unpaid" };
      case "pending":
        return { outcome: "still_pending" };
      case "not_found":
        return { outcome: "error", code: "UNKNOWN_PAYMENT_REFERENCE" };
      case "provider_unavailable":
        return { outcome: "provider_unavailable" };
      case "error":
        return { outcome: "error", code: result.code };
    }
  } catch (error) {
    return { outcome: "error", code: error instanceof DatabaseError ? error.code : "unexpected" };
  }
}

export async function lateCheckPaymentAttempts(
  ctx: PaymentContext,
  options: { limit?: number; windowHours?: number } = {},
): Promise<LateCheckReport> {
  const due = await claimPaymentAttemptsForLateCheck(
    ctx.db,
    ctx.provider.name,
    options.limit ?? DEFAULT_LATE_CHECK_LIMIT,
    options.windowHours ?? LATE_CHECK_WINDOW_HOURS,
  );
  const report: LateCheckReport = { examined: due.length, outcomes: [] };

  for (const attempt of due) {
    const { outcome, code } = await lateCheckPaymentAttempt(ctx, attempt);
    const line: LateCheckReport["outcomes"][number] = { reference: attempt.reference, outcome };
    if (code !== undefined) line.code = code;
    if (attempt.final_check) {
      line.final = true;
      if (UNRESOLVED.has(outcome)) {
        try {
          if (await recordPaymentReconciliationException(ctx.db, attempt.attempt_id, "late_check_unresolved", outcome)) {
            line.exceptionRecorded = true;
          }
        } catch {
          // Counted by the caller's log line through `final` without
          // `exceptionRecorded`; the attempt is not lost (still closed, still
          // visible to an operator through its statements).
        }
      }
    }
    report.outcomes.push(line);
  }

  return report;
}
