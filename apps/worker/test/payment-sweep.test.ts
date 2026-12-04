/**
 * payment-sweep.test.ts — which provider the worker's payment sweep uses
 * (20261204100000). The sweep is the only thing that closes an abandoned
 * Paystack checkout outside local, so it must run with Paystack wherever
 * Paystack is configured, and local must never reach a live account.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lateCheckLogLine, selectSweepProvider, sweepLogLine } from "../src/payment-sweep.ts";

const TEST_KEYS = {
  PAYSTACK_SECRET_KEY: "sk_test_0000000000000000000000000000000000000000", // invariant-allow: placeholder key; tests only check which provider is chosen, nothing calls Paystack
  PAYSTACK_WEBHOOK_SECRET: "whsec_unit_test_secret_000000000000",
};
const LIVE_KEYS = { ...TEST_KEYS, PAYSTACK_SECRET_KEY: "sk_live_stub_0000000000000000000000000000" }; // invariant-allow: placeholder key; proves a live key is refused locally

describe("selectSweepProvider", () => {
  it("local without the opt-in uses the fake (claims only fake attempts)", () => {
    const selected = selectSweepProvider("local", TEST_KEYS);
    assert.equal(selected.provider?.name, "fake");
  });

  it("local with the Paystack test opt-in uses Paystack in test mode", () => {
    const selected = selectSweepProvider("local", { ...TEST_KEYS, KOLEKTO_LOCAL_PAYMENT_PROVIDER: "paystack_test" });
    assert.equal(selected.provider?.name, "paystack");
    assert.equal("testMode" in selected && selected.testMode, true);
  });

  it("local refuses a live key even with the opt-in", () => {
    const selected = selectSweepProvider("local", { ...LIVE_KEYS, KOLEKTO_LOCAL_PAYMENT_PROVIDER: "paystack_test" });
    assert.equal(selected.provider, null);
    assert.equal("reason" in selected && selected.reason, "live_key_refused_in_local");
  });

  it("staging and production use Paystack when it is configured", () => {
    assert.equal(selectSweepProvider("staging", TEST_KEYS).provider?.name, "paystack");
    assert.equal(selectSweepProvider("production", LIVE_KEYS).provider?.name, "paystack");
  });

  it("staging and production never fall back to the fake", () => {
    const selected = selectSweepProvider("production", {});
    assert.equal(selected.provider, null);
    assert.equal("reason" in selected && selected.reason, "no_paystack_key");
  });
});

describe("sweepLogLine", () => {
  it("is silent when nothing was due", () => {
    assert.equal(sweepLogLine({ examined: 0, outcomes: [] }), null);
  });

  it("counts outcomes and flags attempts past their check window that still cannot be settled", () => {
    const line = sweepLogLine({
      examined: 3,
      outcomes: [
        { reference: "A", outcome: "failed" },
        { reference: "B", outcome: "provider_unavailable", pastCheckWindow: true },
        { reference: "C", outcome: "still_pending" },
      ],
    });
    assert.deepEqual(line, {
      msg: "payment_sweep",
      examined: 3,
      failed: 1,
      provider_unavailable: 1,
      still_pending: 1,
      past_window_unresolved: 1,
      severity: "warning",
    });
  });

  it("never logs a reference", () => {
    const line = sweepLogLine({ examined: 1, outcomes: [{ reference: "KLK-SECRETREF", outcome: "expired" }] });
    assert.ok(!JSON.stringify(line).includes("KLK-SECRETREF"));
  });
});

describe("lateCheckLogLine (20261205100000)", () => {
  it("is silent when nothing was due", () => {
    assert.equal(lateCheckLogLine({ examined: 0, outcomes: [] }), null);
  });

  it("an ordinary run with nothing found stays at normal severity", () => {
    const line = lateCheckLogLine({
      examined: 2,
      outcomes: [
        { reference: "A", outcome: "still_unpaid" },
        { reference: "B", outcome: "not_found" },
      ],
    });
    assert.deepEqual(line, { msg: "payment_late_check", examined: 2, still_unpaid: 1, not_found: 1 });
  });

  it("a closed attempt found paid late, or parked, raises a warning", () => {
    const line = lateCheckLogLine({
      examined: 2,
      outcomes: [
        { reference: "A", outcome: "completed" },
        { reference: "B", outcome: "needs_review", code: "already_paid" },
      ],
    });
    assert.deepEqual(line, {
      msg: "payment_late_check",
      examined: 2,
      completed: 1,
      needs_review: 1,
      codes: ["already_paid"],
      severity: "warning",
    });
  });

  it("counts recorded and unrecorded unresolved last looks", () => {
    const line = lateCheckLogLine({
      examined: 3,
      outcomes: [
        { reference: "A", outcome: "provider_unavailable", final: true, exceptionRecorded: true },
        { reference: "B", outcome: "not_found", final: true },
        { reference: "C", outcome: "still_unpaid", final: true },
      ],
    });
    assert.equal(line?.["unresolved_recorded"], 1);
    assert.equal(line?.["unresolved_not_recorded"], 1);
    assert.equal(line?.["severity"], "warning");
  });

  it("never logs a reference", () => {
    const line = lateCheckLogLine({ examined: 1, outcomes: [{ reference: "KLK-SECRETREF", outcome: "completed" }] });
    assert.ok(!JSON.stringify(line).includes("KLK-SECRETREF"));
  });
});
