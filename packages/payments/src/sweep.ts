/**
 * sweep.ts — settles payment attempts nobody came back for (plan §4.3, O-14).
 *
 * A contributor who closes the tab after paying never reaches the callback,
 * and one who never pays leaves an attempt holding stock and, on a member
 * collection, the obligation's one-live-attempt lock. Paystack sends no
 * webhook for an abandoned checkout, so the only way to learn what happened
 * is to ask. The sweep picks up both:
 *
 *   · captured attempts whose T2 did not finish  → run T2 again (idempotent)
 *   · created/initialized attempts past their hold → ask the provider:
 *       succeeded / failed / abandoned / reversed  → record it (T1), capture on success
 *       pending, inside the 24 h check window      → leave it; look again later
 *       pending, past the check window             → expire (releases stock and the lock)
 *       provider has no such payment               → expire
 *       provider did not answer                    → leave it (D-27: timeout ≠ failure)
 *
 * Expiring never loses money: a success the provider reports later for an
 * expired attempt is still captured by record_provider_transaction, and a
 * second payment for an obligation already paid is parked as needs_review
 * (already_paid) by complete_payment_capture — never a second contribution.
 *
 * Which attempts, and when (20261204100000): the database CLAIMS them —
 * SKIP LOCKED, so two sweeps never take the same attempt, and each claimed
 * attempt is pushed out by a bounded backoff (1, 2, 4, 8, 16, then every 30
 * minutes) before the provider is asked. An attempt the provider keeps
 * answering "pending" or not answering at all is therefore asked at most
 * every 30 minutes, and never blocks newer attempts behind it.
 *
 * `reconcilePaymentAttempt` is the one decision per attempt. The worker's
 * sweep and the checkout retry path (retry.ts) both call it, so there is one
 * rule for when an attempt may be closed.
 *
 * One attempt's error never stops the run; it is counted and the next one
 * goes. Pending verifies are not recorded as evidence on every run, so a
 * slow payment does not write a row per sweep.
 */

import { claimPaymentAttemptsForReconciliation, DatabaseError, expirePaymentAttempt, type PaymentAttemptStatus } from "@kolekto/db";

import { capture, type PaymentContext, recordAndCapture } from "./orchestrator.ts";

export type SweepOutcome =
  | "completed"
  | "failed"
  | "expired"
  | "needs_review"
  | "still_pending"
  | "provider_unavailable"
  | "error";

export interface SweepReport {
  examined: number;
  outcomes: { reference: string; outcome: SweepOutcome; code?: string; pastCheckWindow?: boolean }[];
}

/** What reconcilePaymentAttempt needs to know about one attempt. */
export interface ReconcilableAttempt {
  attempt_id: string;
  reference: string;
  status: PaymentAttemptStatus;
  /** Past its stock hold (payment_limits.hold_minutes): the checkout may now be closed. */
  past_hold: boolean;
  /** Past its check window (payment_limits.check_window_hours): a still-pending payment may be released. */
  past_check_window: boolean;
}

export interface ReconcileResult {
  outcome: SweepOutcome;
  code?: string;
}

export const DEFAULT_SWEEP_LIMIT = 50;

/**
 * Ask the provider about one attempt and apply the answer through the normal
 * T1 / T2 / expire functions. Never marks anything failed on a timeout, and
 * never closes an attempt that is still inside its hold unless the provider
 * itself said it failed (T1 decides; an "abandoned" inside the hold is kept —
 * 20261114110000).
 */
export async function reconcilePaymentAttempt(ctx: PaymentContext, attempt: ReconcilableAttempt): Promise<ReconcileResult> {
  try {
    if (attempt.status === "captured") {
      const result = await capture(ctx.db, attempt.attempt_id);
      if (result.outcome === "completed" || result.outcome === "needs_review") return { outcome: result.outcome };
      return { outcome: "error", code: result.outcome === "error" ? result.code : `capture_${result.outcome}` };
    }
    if (attempt.status !== "created" && attempt.status !== "initialized") {
      // Already resolved by someone else (callback, webhook, another sweep).
      return { outcome: settledOutcome(attempt.status) };
    }

    const verified = await ctx.provider.verify(attempt.reference);
    if (verified.outcome === "not_found") {
      return attempt.past_hold ? { outcome: await expire(ctx, attempt.attempt_id) } : { outcome: "still_pending" };
    }
    if (verified.outcome === "unknown") return { outcome: "provider_unavailable" };
    if (verified.outcome === "refused") return { outcome: "error", code: "verify_refused" };
    if (verified.value.status === "pending") {
      return attempt.past_check_window ? { outcome: await expire(ctx, attempt.attempt_id) } : { outcome: "still_pending" };
    }

    const result = await recordAndCapture(ctx.db, verified.value);
    switch (result.outcome) {
      case "completed":
      case "needs_review":
      case "failed":
        return { outcome: result.outcome };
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

export async function sweepPaymentAttempts(
  ctx: PaymentContext,
  options: { limit?: number } = {},
): Promise<SweepReport> {
  const due = await claimPaymentAttemptsForReconciliation(ctx.db, ctx.provider.name, options.limit ?? DEFAULT_SWEEP_LIMIT);
  const report: SweepReport = { examined: due.length, outcomes: [] };

  for (const attempt of due) {
    const { outcome, code } = await reconcilePaymentAttempt(ctx, attempt);
    report.outcomes.push({
      reference: attempt.reference,
      outcome,
      ...(code === undefined ? {} : { code }),
      ...(attempt.past_check_window ? { pastCheckWindow: true } : {}),
    });
  }

  return report;
}

function settledOutcome(status: PaymentAttemptStatus): SweepOutcome {
  if (status === "expired") return "expired";
  if (status === "completed") return "completed";
  if (status === "needs_review") return "needs_review";
  if (status === "failed") return "failed";
  return "still_pending";
}

async function expire(ctx: PaymentContext, attemptId: string): Promise<SweepOutcome> {
  const status = await expirePaymentAttempt(ctx.db, attemptId);
  // Something else moved it first (a webhook, the callback): report what it is now.
  return settledOutcome(status);
}
