/**
 * checkout-refusal.test.ts — which initialize refusals are about the
 * contributor's email address. The provider decides: the cases below are
 * Paystack's real answers (TEST mode, 2026-12-02) plus refusals that must
 * stay generic.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isEmailRefusal } from "../src/orchestrator.ts";

describe("isEmailRefusal", () => {
  it("recognises Paystack's answer to a bad email address", () => {
    assert.equal(isEmailRefusal({ providerCode: "invalid_params", message: '"email" must be a valid email' }), true);
    assert.equal(isEmailRefusal({ providerCode: null, message: "Invalid Email Address Passed" }), true);
  });

  it("keeps every other refusal generic", () => {
    assert.equal(isEmailRefusal({ providerCode: "invalid_params", message: '"amount" must be a number' }), false);
    assert.equal(isEmailRefusal({ providerCode: "duplicate_reference", message: "Duplicate Transaction Reference" }), false);
    assert.equal(isEmailRefusal({ providerCode: null, message: "" }), false);
    // "email" only as part of another word is not about the address.
    assert.equal(isEmailRefusal({ providerCode: null, message: "emailing is disabled for this merchant" }), false);
  });
});
