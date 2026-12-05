/**
 * payment-review.ts — a Kolekto operator investigates and resolves a payment
 * under review (20261205100100).
 *
 * Cases: attempts parked as needs_review, and closed attempts the late
 * re-check could not settle (late-check.ts). Organisers see these as "Being
 * checked" and cannot act on them; only an operator — someone running this on
 * a server connection that may run the payment functions — can.
 *
 * Evidence first, always. `inspectPaymentReview` reads the case and asks the
 * provider now (a read). `resolvePaymentReview` asks the provider again and
 * records what it says through T1 — recordAndCapture, the same path as a
 * webhook — BEFORE asking the database to record the decision, and the
 * database refuses any decision the recorded statement does not support:
 *
 *   investigating          — a note only (no evidence needed)
 *   confirmed_unsuccessful — the provider holds no money (failed, abandoned,
 *                            reversed, or has no such payment)
 *   refund_required        — the provider holds money Kolekto must not apply
 *                            (already paid, mismatch, stock, obligation
 *                            changed): handed to the separate refund/support
 *                            process; nothing is refunded here
 *   settled                — the provider confirms success: a closed attempt
 *                            is settled by T1/T2 themselves; a needs_review
 *                            attempt parked only for an unrecognised status is
 *                            settled by the database through T2
 *
 * If the provider's answer settles a closed attempt during the decision (T1/T2
 * on a success), that is the authoritative path working, whatever outcome was
 * asked for; the database then refuses an outcome that contradicts it, and the
 * operator records `settled`.
 */

import type { ProviderPaymentStatus } from "@kolekto/adapters";
import {
  DatabaseError,
  getPaymentReviewCase,
  listPaymentReviewQueue,
  type PaymentReviewOutcome,
  type PaymentReviewQueueRow,
  resolvePaymentReviewCase,
  type ResolvePaymentReviewResult,
} from "@kolekto/db";

import { type ConfirmPaymentResult, type PaymentContext, recordAndCapture } from "./orchestrator.ts";

export type ProviderNow =
  | { kind: "statement"; status: ProviderPaymentStatus; providerTransactionId: string; amountKobo: string; currency: string }
  | { kind: "not_found" }
  | { kind: "unavailable"; reason: string }
  | { kind: "refused" };

async function askProvider(ctx: PaymentContext, reference: string) {
  return ctx.provider.verify(reference);
}

function summarise(verified: Awaited<ReturnType<typeof askProvider>>): ProviderNow {
  if (verified.outcome === "ok") {
    return {
      kind: "statement",
      status: verified.value.status,
      providerTransactionId: verified.value.providerTransactionId,
      amountKobo: verified.value.amount.toString(),
      currency: verified.value.currency,
    };
  }
  if (verified.outcome === "not_found") return { kind: "not_found" };
  if (verified.outcome === "unknown") return { kind: "unavailable", reason: verified.reason };
  return { kind: "refused" };
}

export async function listOpenPaymentReviews(ctx: PaymentContext, limit = 50): Promise<PaymentReviewQueueRow[]> {
  return listPaymentReviewQueue(ctx.db, limit);
}

/** The case as recorded, and what the provider says about it right now (a read: nothing is written). */
export async function inspectPaymentReview(
  ctx: PaymentContext,
  reference: string,
): Promise<{ case: Record<string, unknown>; providerNow: ProviderNow }> {
  const recorded = await getPaymentReviewCase(ctx.db, reference);
  return { case: recorded, providerNow: summarise(await askProvider(ctx, reference)) };
}

export interface PaymentReviewDecision {
  reference: string;
  outcome: PaymentReviewOutcome;
  note: string;
  /** The deciding operator's Kolekto user id: the audit actor. */
  operatorUserId: string;
}

export type ResolvePaymentReviewOutcome =
  | { kind: "recorded"; result: ResolvePaymentReviewResult; providerNow: ProviderNow; recordedStatement: ConfirmPaymentResult | null }
  /** No decision can rest on silence: try again later. Nothing was written. */
  | { kind: "provider_unavailable"; providerNow: ProviderNow }
  /** The database refused the decision (the evidence does not support it, the case is closed…). */
  | { kind: "refused"; code: string; providerNow: ProviderNow; recordedStatement: ConfirmPaymentResult | null };

export async function resolvePaymentReview(
  ctx: PaymentContext,
  decision: PaymentReviewDecision,
): Promise<ResolvePaymentReviewOutcome> {
  let providerNow: ProviderNow = { kind: "unavailable", reason: "not asked" };
  let recordedStatement: ConfirmPaymentResult | null = null;
  let evidenceTransactionId: string | null = null;
  let evidenceStatus: string | null = null;

  if (decision.outcome !== "investigating") {
    const verified = await askProvider(ctx, decision.reference);
    providerNow = summarise(verified);
    if (verified.outcome === "unknown" || verified.outcome === "refused") return { kind: "provider_unavailable", providerNow };
    if (verified.outcome === "not_found") {
      evidenceStatus = "not_found";
    } else {
      // T1 (and T2 on a success): the statement is recorded as evidence the
      // database can check, and a success is settled the normal way.
      recordedStatement = await recordAndCapture(ctx.db, verified.value);
      evidenceTransactionId = verified.value.providerTransactionId;
      evidenceStatus = verified.value.status;
    }
  }

  try {
    const result = await resolvePaymentReviewCase(ctx.db, {
      reference: decision.reference,
      outcome: decision.outcome,
      note: decision.note,
      operatorUserId: decision.operatorUserId,
      evidenceTransactionId,
      evidenceStatus,
    });
    return { kind: "recorded", result, providerNow, recordedStatement };
  } catch (error) {
    if (error instanceof DatabaseError) return { kind: "refused", code: error.code, providerNow, recordedStatement };
    throw error;
  }
}
