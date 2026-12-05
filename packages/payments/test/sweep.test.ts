/**
 * sweep.test.ts — the sweep's decisions, without a database.
 *
 * The integration file (apps/worker/test/integration/payments-orchestrator)
 * proves the sweep against the real functions, but inside one rolled-back
 * transaction no attempt can be past its hold (the hold end is frozen and
 * now() does not move). So the branches that depend on time are proved here,
 * against a scripted database that records every call the sweep makes.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createFakePaymentProvider, type FakeScenario } from "@kolekto/adapters";
import type { PaymentDb } from "@kolekto/db";

import { reconcileBlockingAttempts } from "../src/retry.ts";
import { reconcilePaymentAttempt, sweepPaymentAttempts } from "../src/sweep.ts";

interface Due {
  attempt_id: string;
  reference: string;
  status: "created" | "initialized" | "captured";
  past_hold: boolean;
  past_check_window: boolean;
  cycle_key?: string | null;
  hold_expires_at?: Date;
}

/** A PaymentDb whose only "SQL" is recognising which payment function was called. */
function scriptedDb(due: Due[], options: { failExpireFor?: string } = {}) {
  const calls: string[] = [];
  const claims: string[] = [];
  const db: PaymentDb = async (fn) => {
    const tx = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      if (text.includes("app.claim_payment_attempts_for_reconciliation")) {
        claims.push(`${String(values[0])}:${String(values[1])}`);
        return Promise.resolve(due);
      }
      if (text.includes("app.live_payment_attempts_for_member")) return Promise.resolve(due);
      if (text.includes("app.expire_payment_attempt")) {
        calls.push(`expire:${String(values[0])}`);
        if (values[0] === options.failExpireFor) return Promise.reject(new Error("PAYMENT_ATTEMPT_STILL_HELD: raced"));
        return Promise.resolve([{ s: "expired" }]);
      }
      if (text.includes("app.complete_payment_capture")) {
        calls.push(`capture:${String(values[0])}`);
        return Promise.resolve([{ contribution_id: "contribution-1", status: "completed", review_reason: null }]);
      }
      if (text.includes("app.record_provider_transaction")) {
        const status = String(values[4]);
        calls.push(`record:${String(values[0])}:${status}`);
        const next = status === "succeeded" ? "captured" : status === "failed" || status === "abandoned" ? "failed" : "initialized";
        return Promise.resolve([{ attempt_id: `id-${String(values[0])}`, status: next, review_reason: null }]);
      }
      return Promise.reject(new Error(`unexpected SQL: ${text}`));
    };
    return fn(tx as never);
  };
  return { db, calls, claims };
}

const due = (reference: string, status: Due["status"], pastWindow = false, pastHold = true): Due => ({
  attempt_id: `id-${reference}`,
  reference,
  status,
  past_hold: pastHold,
  past_check_window: pastWindow,
});

function provider(scenarios: Record<string, FakeScenario>) {
  return createFakePaymentProvider({ webhookSecret: "unit-test-secret", scenarios });
}

describe("sweepPaymentAttempts", () => {
  it("expires an attempt the provider has never heard of", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized")]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "not_found" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "expired" }]);
    assert.deepEqual(calls, ["expire:id-R1"]);
  });

  it("leaves a pending payment alone inside the check window, and writes nothing", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized", false)]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "pending" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "still_pending" }]);
    assert.deepEqual(calls, []);
  });

  it("expires a payment still pending after the check window", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized", true)]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "pending" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "expired", pastCheckWindow: true }]);
    assert.deepEqual(calls, ["expire:id-R1"]);
  });

  it("does nothing when the provider does not answer (D-27: timeout is not failure)", async () => {
    const { db, calls } = scriptedDb([due("R1", "created", true)]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "verify_timeout" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "provider_unavailable", pastCheckWindow: true }]);
    assert.deepEqual(calls, []);
  });

  it("records a success the contributor never came back for, then captures it", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized")]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "success" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "completed" }]);
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
  });

  it("records a declined payment as failed", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized")]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "payment_failed" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "failed" }]);
    assert.deepEqual(calls, ["record:R1:failed"]);
  });

  it("finishes a captured attempt without asking the provider again", async () => {
    const { db, calls } = scriptedDb([due("R1", "captured")]);
    const fake = provider({});
    const report = await sweepPaymentAttempts({ db, provider: fake });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "completed" }]);
    assert.deepEqual(calls, ["capture:id-R1"]);
    assert.deepEqual(fake.verifyCalls, []);
  });

  it("one attempt's error does not stop the run", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized"), due("R2", "initialized")], { failExpireFor: "id-R1" });
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "not_found", R2: "not_found" }) });
    assert.deepEqual(report.outcomes, [
      { reference: "R1", outcome: "error", code: "PAYMENT_ATTEMPT_STILL_HELD" },
      { reference: "R2", outcome: "expired" },
    ]);
    assert.deepEqual(calls, ["expire:id-R1", "expire:id-R2"]);
  });

  it("claims through the database with this provider and the limit (20261204100000)", async () => {
    const { db, claims } = scriptedDb([]);
    const report = await sweepPaymentAttempts({ db, provider: provider({}) }, { limit: 7 });
    assert.equal(report.examined, 0);
    assert.deepEqual(claims, ["fake:7"]);
  });

  it("an abandoned checkout past its hold is recorded failed, which releases the lock", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized")]);
    const report = await sweepPaymentAttempts({ db, provider: provider({ R1: "abandoned" }) });
    assert.deepEqual(report.outcomes, [{ reference: "R1", outcome: "failed" }]);
    assert.deepEqual(calls, ["record:R1:abandoned"]);
  });

  it("a delayed success after the browser closed is captured once, never twice", async () => {
    const { db, calls } = scriptedDb([due("R1", "initialized")]);
    const fake = provider({ R1: "success" });
    await sweepPaymentAttempts({ db, provider: fake });
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
  });
});

describe("reconcilePaymentAttempt — inside the hold", () => {
  it("never expires an attempt the provider has not heard of while its hold runs", async () => {
    const { db, calls } = scriptedDb([]);
    const result = await reconcilePaymentAttempt({ db, provider: provider({ R1: "not_found" }) }, due("R1", "created", false, false));
    assert.deepEqual(result, { outcome: "still_pending" });
    assert.deepEqual(calls, []);
  });

  it("keeps a pending payment inside its hold", async () => {
    const { db, calls } = scriptedDb([]);
    const result = await reconcilePaymentAttempt({ db, provider: provider({ R1: "pending" }) }, due("R1", "initialized", false, false));
    assert.deepEqual(result, { outcome: "still_pending" });
    assert.deepEqual(calls, []);
  });

  it("does nothing when the provider does not answer, whatever the hold", async () => {
    const { db, calls } = scriptedDb([]);
    const result = await reconcilePaymentAttempt({ db, provider: provider({ R1: "verify_timeout" }) }, due("R1", "initialized", false, false));
    assert.deepEqual(result, { outcome: "provider_unavailable" });
    assert.deepEqual(calls, []);
  });
});

describe("reconcileBlockingAttempts (checkout retry, 20261204100000)", () => {
  const live = (reference: string, cycleKey: string | null, pastHold: boolean): Due => ({
    ...due(reference, "initialized", false, pastHold),
    cycle_key: cycleKey,
    hold_expires_at: new Date("2026-12-02T10:30:00Z"),
  });

  it("releases an abandoned checkout past its hold so the member can pay again", async () => {
    const { db, calls } = scriptedDb([live("R1", null, true)]);
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "abandoned" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.released, true);
    assert.equal(report.paid, false);
    assert.equal(report.stillHeld, 0);
    assert.deepEqual(calls, ["record:R1:abandoned"]);
  });

  it("reports a payment that actually succeeded as paid — no second checkout", async () => {
    const { db, calls } = scriptedDb([live("R1", null, false)]);
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "success" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.paid, true);
    assert.equal(report.released, false);
    assert.deepEqual(calls, ["record:R1:succeeded", "capture:id-R1"]);
  });

  it("keeps a checkout still inside its hold and says when the hold ends", async () => {
    const { db, calls } = scriptedDb([live("R1", null, false)]);
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "pending" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.stillHeld, 1);
    assert.equal(report.released, false);
    assert.equal(report.heldUntil?.toISOString(), "2026-12-02T10:30:00.000Z");
    assert.deepEqual(calls, []);
  });

  it("keeps the lock when Paystack cannot be reached (timeout is not failure)", async () => {
    const { db, calls } = scriptedDb([live("R1", null, true)]);
    const report = await reconcileBlockingAttempts({ db, provider: provider({ R1: "verify_timeout" }) }, { collectionId: "c", memberId: "m", cycleKey: null });
    assert.equal(report.stillHeld, 1);
    assert.equal(report.released, false);
    assert.deepEqual(calls, []);
  });

  it("with a period chosen, only that period's attempts are touched", async () => {
    const { db, calls } = scriptedDb([live("R1", "2026-10", true), live("R2", "2026-11", true)]);
    const fake = provider({ R1: "abandoned", R2: "abandoned" });
    const report = await reconcileBlockingAttempts({ db, provider: fake }, { collectionId: "c", memberId: "m", cycleKey: "2026-11" });
    assert.equal(report.examined, 1);
    assert.deepEqual(calls, ["record:R2:abandoned"]);
    assert.deepEqual(fake.verifyCalls, ["R2"]);
  });
});
