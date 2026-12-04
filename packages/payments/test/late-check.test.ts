/**
 * late-check.test.ts — the late-success re-check's decisions (20261205100000),
 * the retry's under-review / pending-until reporting, and the operator review
 * service, without a database.
 *
 * The database side (the claim's window and backoff, T1 moving a
 * closed attempt to captured, T2 settling only the attempt's own obligation,
 * exactly-once contributions, the review evidence rules) is proved by pgTAP
 * (supabase/tests/88–91). Here: which
 * payment functions the TypeScript calls, with what, and what it reports —
 * against a scripted database that records every call.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFakePaymentProvider, type FakeScenario } from "@kolekto/adapters";
import type { PaymentDb } from "@kolekto/db";

import { lateCheckPaymentAttempts } from "../src/late-check.ts";
import { resolvePaymentReview } from "../src/payment-review.ts";
import { reconcileBlockingAttempts } from "../src/retry.ts";

interface ClaimRow {
  attempt_id: string;
  reference: string;
  status: "expired" | "failed";
  checks: number;
  final_check: boolean;
  window_ends_at: Date;
}

interface ScriptOptions {
  /** What T2 answers for an attempt id (default: completed). */
  capture?: Record<string, { status: "completed" | "needs_review"; review_reason: string | null }>;
  /** What T1 answers for a succeeded statement (default: captured). */
  recordSucceededAs?: "captured" | "needs_review";
  /** Exception rows already present (attempt ids): the insert does nothing. */
  exceptionsPresent?: Set<string>;
  failExceptionInsert?: boolean;
  /** live_payment_attempts_for_member rows (retry tests). */
  live?: unknown[];
  /** resolve_payment_review: throw this message instead of answering. */
  resolveRaises?: string;
}

function scriptedDb(claim: ClaimRow[], options: ScriptOptions = {}) {
  const calls: string[] = [];
  const claims: string[] = [];
  const resolves: unknown[][] = [];
  const exceptions = options.exceptionsPresent ?? new Set<string>();
  const db: PaymentDb = async (fn) => {
    const tx = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      if (text.includes("app.claim_payment_attempts_for_late_check")) {
        claims.push(values.map(String).join(":"));
        return Promise.resolve(claim);
      }
      if (text.includes("app.live_payment_attempts_for_member")) return Promise.resolve(options.live ?? []);
      if (text.includes("app.record_payment_reconciliation_exception")) {
        calls.push(`exception:${String(values[0])}:${String(values[2])}`);
        if (options.failExceptionInsert) return Promise.reject(new Error("boom"));
        const recorded = !exceptions.has(String(values[0]));
        exceptions.add(String(values[0]));
        return Promise.resolve([{ recorded }]);
      }
      if (text.includes("app.record_provider_transaction")) {
        const status = String(values[4]);
        calls.push(`record:${String(values[0])}:${status}`);
        const next =
          status === "succeeded"
            ? (options.recordSucceededAs ?? "captured")
            : status === "unrecognised"
              ? "needs_review"
              : status === "failed" || status === "abandoned"
                ? "expired" // a closed attempt stays closed: T1 never re-fails it
                : "expired";
        return Promise.resolve([
          { attempt_id: `id-${String(values[0])}`, status: next, review_reason: next === "needs_review" ? "provider_status_unrecognised" : null },
        ]);
      }
      if (text.includes("app.complete_payment_capture")) {
        const id = String(values[0]);
        calls.push(`capture:${id}`);
        const answer = options.capture?.[id] ?? { status: "completed", review_reason: null };
        return Promise.resolve([
          { contribution_id: answer.status === "completed" ? "contribution-1" : null, status: answer.status, review_reason: answer.review_reason },
        ]);
      }
      if (text.includes("app.expire_payment_attempt")) {
        calls.push(`expire:${String(values[0])}`);
        return Promise.resolve([{ s: "expired" }]);
      }
      if (text.includes("app.resolve_payment_review")) {
        resolves.push(values);
        calls.push(`resolve:${String(values[0])}:${String(values[1])}`);
        if (options.resolveRaises) return Promise.reject(new Error(options.resolveRaises));
        return Promise.resolve([{ resolution_id: "res-1", attempt_status: "completed", contribution_id: "contribution-1" }]);
      }
      return Promise.reject(new Error(`unexpected SQL: ${text}`));
    };
    return fn(tx as never);
  };
  return { db, calls, claims, resolves };
}

const WINDOW_END = new Date("2026-12-05T10:00:00Z");
const closed = (reference: string, final = false, status: ClaimRow["status"] = "expired"): ClaimRow => ({
  attempt_id: `id-${reference}`,
  reference,
  status,
  checks: final ? 9 : 0,
  final_check: final,
  window_ends_at: WINDOW_END,
});

function provider(scenarios: Record<string, FakeScenario>) {
  return createFakePaymentProvider({ webhookSecret: "unit-test-secret", scenarios });
}

describe("lateCheckPaymentAttempts", () => {
  it("claims with this provider, the limit and the 72 h window", async () => {
    const { db, claims } = scriptedDb([]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({}) }, { limit: 7 });
    assert.equal(report.examined, 0);
    assert.deepEqual(claims, ["fake:7:72"]);
  });

  it("an expired attempt that later succeeded is recorded and settled through T1 then T2, once", async () => {
    const { db, calls } = scriptedDb([closed("R1")]);
    const fake = provider({ R1: "success" });
    const report = await lateCheckPaymentAttempts({ db, provider: fake });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "completed" }]);
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
    // Asked by the attempt's ORIGINAL reference.
    assert.deepEqual(fake.verifyCalls, ["R1"]);
  });

  it("an attempt that stays unsuccessful writes nothing and records no exception before its last look", async () => {
    const { db, calls } = scriptedDb([closed("R1", false, "failed"), closed("R2")]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "payment_failed", R2: "abandoned" }) });
    assert.deepEqual(report.outcomes, [
      { reference: "R1", outcome: "still_unpaid" },
      { reference: "R2", outcome: "still_unpaid" },
    ]);
    assert.deepEqual(calls, []);
  });

  it("an unsuccessful answer on the last look is resolved (no money), so no exception is recorded", async () => {
    const { db, calls } = scriptedDb([closed("R1", true)]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "abandoned" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "still_unpaid", final: true }]);
    assert.deepEqual(calls, []);
  });

  it("an attempt Paystack cannot verify writes nothing before its last look", async () => {
    const { db, calls } = scriptedDb([closed("R1"), closed("R2")]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "verify_timeout", R2: "not_found" }) });
    assert.deepEqual(report.outcomes, [
      { reference: "R1", outcome: "provider_unavailable" },
      { reference: "R2", outcome: "not_found" },
    ]);
    assert.deepEqual(calls, []);
  });

  it("an attempt still unverifiable on its last look is recorded for an operator, once", async () => {
    const present = new Set<string>();
    const first = scriptedDb([closed("R1", true), closed("R2", true), closed("R3", true)], { exceptionsPresent: present });
    const report = await lateCheckPaymentAttempts({ db: first.db, provider: provider({ R1: "verify_timeout", R2: "not_found", R3: "pending" }) });
    assert.deepEqual(report.outcomes, [
      { reference: "R1", outcome: "provider_unavailable", final: true, exceptionRecorded: true },
      { reference: "R2", outcome: "not_found", final: true, exceptionRecorded: true },
      { reference: "R3", outcome: "still_pending", final: true, exceptionRecorded: true },
    ]);
    assert.deepEqual(first.calls, [
      "exception:id-R1:provider_unavailable",
      "exception:id-R2:not_found",
      "exception:id-R3:still_pending",
    ]);

    // A second final look (duplicate run) finds the record already there.
    const again = scriptedDb([closed("R1", true)], { exceptionsPresent: present });
    const second = await lateCheckPaymentAttempts({ db: again.db, provider: provider({ R1: "verify_timeout" }) });
    assert.deepEqual(second.outcomes, [{ reference: "R1", outcome: "provider_unavailable", final: true }]);
  });

  it("a late success after another payment already settled the period is parked, not applied twice", async () => {
    const { db, calls } = scriptedDb([closed("R1")], { capture: { "id-R1": { status: "needs_review", review_reason: "already_paid" } } });
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "success" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "needs_review", code: "already_paid" }]);
    // One T1, one T2 on the attempt's own id — no other obligation is touched.
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
  });

  it("an unrecognised provider status is recorded and parked for review, never settled", async () => {
    const { db, calls } = scriptedDb([closed("R1")]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "unrecognised_status" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "needs_review", code: "provider_status_unrecognised" }]);
    assert.deepEqual(calls, ["record:R1:unrecognised"]);
  });

  it("a success found on the very last look near the end of the window is settled, with no exception", async () => {
    const { db, calls } = scriptedDb([closed("R1", true)]);
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "success" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "completed", final: true }]);
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
  });

  it("a failure to record the exception does not stop the run or hide the attempt", async () => {
    const { db } = scriptedDb([closed("R1", true), closed("R2")], { failExceptionInsert: true });
    const report = await lateCheckPaymentAttempts({ db, provider: provider({ R1: "verify_timeout", R2: "success" }) });
    assert.deepEqual(report.outcomes, [
      { reference: "R1", outcome: "provider_unavailable", final: true },
      { reference: "R2", outcome: "completed" },
    ]);
  });
});

describe("reconcileBlockingAttempts — needs_review is not paid (session 80)", () => {
  const live = (reference: string, pastHold: boolean) => ({
    attempt_id: `id-${reference}`,
    reference,
    status: "initialized",
    past_hold: pastHold,
    past_check_window: false,
    cycle_key: null,
    hold_expires_at: new Date("2026-12-02T10:30:00Z"),
    check_until: new Date("2026-12-03T10:00:00Z"),
  });

  it("an earlier payment parked for review is reported under review, not paid", async () => {
    const { db } = scriptedDb([], {
      live: [live("R1", true)],
      capture: { "id-R1": { status: "needs_review", review_reason: "already_paid" } },
    });
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "success" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.underReview, true);
    assert.equal(report.paid, false);
    assert.equal(report.released, false);
  });

  it("past the hold with Paystack still pending, reports the attempt's own check-window end", async () => {
    const { db, calls } = scriptedDb([], { live: [live("R1", true)] });
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "pending" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.stillHeld, 1);
    assert.equal(report.heldUntil, null);
    assert.equal(report.pendingUntil?.toISOString(), "2026-12-03T10:00:00.000Z");
    assert.equal(report.unverified, false);
    assert.deepEqual(calls, []);
  });

  it("past the hold with no answer, promises no time (unverified)", async () => {
    const { db } = scriptedDb([], { live: [live("R1", true)] });
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "verify_timeout" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.stillHeld, 1);
    assert.equal(report.heldUntil, null);
    assert.equal(report.pendingUntil, null);
    assert.equal(report.unverified, true);
  });
});

describe("resolvePaymentReview (operator)", () => {
  const decision = (outcome: "investigating" | "confirmed_unsuccessful" | "refund_required" | "settled") => ({
    reference: "R1",
    outcome,
    note: "checked the dashboard",
    operatorUserId: "00000000-0000-4000-8000-000000000001",
  });

  it("investigating is a note only: the provider is not asked and no evidence is passed", async () => {
    const { db, calls, resolves } = scriptedDb([]);
    const fake = provider({ R1: "success" });
    const result = await resolvePaymentReview({ db, provider: fake }, decision("investigating"));
    assert.equal(result.kind, "recorded");
    assert.deepEqual(fake.verifyCalls, []);
    assert.deepEqual(calls, ["resolve:R1:investigating"]);
    assert.deepEqual(resolves[0]!.slice(4), [null, null]);
  });

  it("no decision rests on silence: a provider timeout writes nothing", async () => {
    const { db, calls } = scriptedDb([]);
    const result = await resolvePaymentReview({ db, provider: provider({ R1: "verify_timeout" }) }, decision("confirmed_unsuccessful"));
    assert.equal(result.kind, "provider_unavailable");
    assert.deepEqual(calls, []);
  });

  it("a provider that has no such payment is passed as not_found evidence, with nothing recorded through T1", async () => {
    const { db, calls, resolves } = scriptedDb([]);
    const result = await resolvePaymentReview({ db, provider: provider({ R1: "not_found" }) }, decision("confirmed_unsuccessful"));
    assert.equal(result.kind, "recorded");
    assert.deepEqual(calls, ["resolve:R1:confirmed_unsuccessful"]);
    assert.deepEqual(resolves[0]!.slice(4), [null, "not_found"]);
  });

  it("a success is recorded through T1/T2 first, and the decision cites that exact statement", async () => {
    const { db, calls, resolves } = scriptedDb([]);
    const fake = provider({ R1: "success" });
    const result = await resolvePaymentReview({ db, provider: fake }, decision("settled"));
    assert.equal(result.kind, "recorded");
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1", "resolve:R1:settled"]);
    const verified = await fake.verify("R1");
    assert.equal(verified.outcome, "ok");
    if (verified.outcome === "ok") assert.deepEqual(resolves[0]!.slice(4), [verified.value.providerTransactionId, "succeeded"]);
  });

  it("a decision the database refuses is reported with its code", async () => {
    const { db } = scriptedDb([], { resolveRaises: "PAYMENT_REVIEW_EVIDENCE_MISMATCH: no" });
    const result = await resolvePaymentReview({ db, provider: provider({ R1: "payment_failed" }) }, decision("settled"));
    assert.equal(result.kind, "refused");
    if (result.kind === "refused") assert.equal(result.code, "PAYMENT_REVIEW_EVIDENCE_MISMATCH");
  });
});
