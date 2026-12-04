import { describe, expect, it } from "vitest";

import { PAYMENT_UNDER_REVIEW_MESSAGE, paymentInProgressMessage } from "./in-progress-message.ts";

describe("paymentInProgressMessage", () => {
  const now = new Date("2026-12-02T10:00:00Z"); // 11:00 in Lagos

  it("names the Lagos time the earlier checkout's hold ends", () => {
    const message = paymentInProgressMessage({ heldUntil: new Date("2026-12-02T10:25:00Z") }, now);
    expect(message).toMatch(/try again after 11:25\s?am/i);
  });

  it("past the hold, with Paystack still pending, names the real check-window end in Lagos time", () => {
    const message = paymentInProgressMessage(
      { heldUntil: new Date("2026-12-02T09:55:00Z"), pendingUntil: new Date("2026-12-03T09:30:00Z") },
      now,
    );
    expect(message).toMatch(/still confirming/);
    expect(message).toMatch(/don't pay again/);
    // 09:30 UTC = 10:30 in Lagos, on 3 Dec.
    expect(message).toMatch(/3 Dec/);
    expect(message).toMatch(/10:30\s?am/i);
    expect(message).toMatch(/Lagos time/);
    expect(message).not.toMatch(/try again after/);
  });

  it("does not give a time already passed", () => {
    const message = paymentInProgressMessage(
      { heldUntil: new Date("2026-12-02T09:55:00Z"), pendingUntil: new Date("2026-12-02T09:58:00Z") },
      now,
    );
    expect(message).not.toMatch(/after|by \d/);
    expect(message).toMatch(/could not confirm/);
    expect(message).toMatch(/don't pay again/);
  });

  it("with nothing known, promises no time and never says the payment was received", () => {
    const message = paymentInProgressMessage({ heldUntil: null }, now);
    expect(message).toMatch(/could not confirm/);
    expect(message).not.toMatch(/\d{1,2}:\d{2}/);
    expect(message).not.toMatch(/received/i);
  });
});

describe("PAYMENT_UNDER_REVIEW_MESSAGE", () => {
  it("says the payment needs verification and not to pay again, without claiming it was received", () => {
    expect(PAYMENT_UNDER_REVIEW_MESSAGE).toMatch(/needs to be verified/);
    expect(PAYMENT_UNDER_REVIEW_MESSAGE).toMatch(/don't make another payment/);
    expect(PAYMENT_UNDER_REVIEW_MESSAGE).toMatch(/looking into it/);
    expect(PAYMENT_UNDER_REVIEW_MESSAGE).not.toMatch(/received|confirmed|paid/i);
  });
});
