/**
 * retry.ts — what a member's new checkout does when an older attempt still
 * holds their obligation (PAYMENT_IN_PROGRESS, 20261204100000).
 *
 * The older attempt is usually a Paystack checkout the member closed. Paystack
 * sends nothing for that, so instead of waiting for the sweep, the retry asks
 * Paystack about each attempt that can hold this member's lock, through the
 * same `reconcilePaymentAttempt` decision the sweep uses:
 *
 *   · Paystack says it succeeded      → it is captured (T1/T2) — the member has paid
 *   · …but T2 parks it (needs_review) → NOT paid: under review (already paid,
 *                                        mismatch…); the member must not pay again
 *   · Paystack says it failed          → recorded failed (T1) — the lock is released
 *   · abandoned / not found, past hold → closed — the lock is released
 *   · abandoned / pending inside hold  → kept: the member may still be on the
 *                                        payment page in another tab
 *   · pending past the hold            → kept until the check window ends
 *                                        (check_until, 24 h): Paystack may still
 *                                        complete it
 *   · Paystack did not answer          → kept (D-27: a timeout is not a failure)
 *
 * Nothing here writes a status itself; it only reports what the database now
 * says, so the caller can start one new checkout, say "already paid", say
 * "under review", or say until when the earlier payment holds — the times come
 * from the attempt rows (hold_expires_at, check_until), never from a guess.
 */

import { listLivePaymentAttemptsForMember } from "@kolekto/db";

import type { PaymentContext } from "./orchestrator.ts";
import { reconcilePaymentAttempt, type SweepOutcome } from "./sweep.ts";

export interface BlockingAttemptReport {
  /** Live attempts examined (each could hold this member's obligation lock). */
  examined: number;
  /** At least one attempt was closed as failed/expired just now. */
  released: boolean;
  /** At least one attempt is confirmed paid: completed, with its contribution recorded. */
  paid: boolean;
  /** At least one attempt is parked for review (needs_review): money may have moved, but nothing is applied. */
  underReview: boolean;
  /** Attempts still holding the lock. */
  stillHeld: number;
  /** The latest hold end among attempts kept because their checkout may still be open (null when none). */
  heldUntil: Date | null;
  /** The latest check-window end among attempts kept because Paystack still says pending past the hold. */
  pendingUntil: Date | null;
  /** At least one attempt past its hold could not be checked just now (no answer, or an error). */
  unverified: boolean;
  outcomes: { reference: string; outcome: SweepOutcome; code?: string }[];
}

/**
 * Reconcile the attempts that can block this member's checkout. With a
 * `cycleKey` (a recurring period) only that period's attempts are asked
 * about; without one, every live attempt this member has on the collection.
 */
export async function reconcileBlockingAttempts(
  ctx: PaymentContext,
  input: { collectionId: string; memberId: string; cycleKey: string | null },
): Promise<BlockingAttemptReport> {
  const live = await listLivePaymentAttemptsForMember(ctx.db, input.collectionId, input.memberId);
  const candidates = live.filter(
    (a) => a.status !== "captured" && (input.cycleKey === null || a.cycle_key === input.cycleKey),
  );

  const report: BlockingAttemptReport = {
    examined: candidates.length,
    released: false,
    paid: false,
    underReview: false,
    stillHeld: 0,
    heldUntil: null,
    pendingUntil: null,
    unverified: false,
    outcomes: [],
  };

  const later = (current: Date | null, value: Date): Date => (current === null || value > current ? value : current);

  for (const attempt of candidates) {
    const { outcome, code } = await reconcilePaymentAttempt(ctx, attempt);
    report.outcomes.push(code === undefined ? { reference: attempt.reference, outcome } : { reference: attempt.reference, outcome, code });
    if (outcome === "failed" || outcome === "expired") {
      report.released = true;
    } else if (outcome === "completed") {
      report.paid = true;
    } else if (outcome === "needs_review") {
      report.underReview = true;
    } else {
      report.stillHeld += 1;
      if (!attempt.past_hold) {
        report.heldUntil = later(report.heldUntil, new Date(attempt.hold_expires_at));
      } else if (outcome === "still_pending") {
        report.pendingUntil = later(report.pendingUntil, new Date(attempt.check_until));
      } else {
        // No answer, or an error: nothing is known about it yet.
        report.unverified = true;
      }
    }
  }

  return report;
}
