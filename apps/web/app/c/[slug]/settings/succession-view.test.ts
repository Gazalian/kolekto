import { describe, expect, it } from "vitest";

import { resignMode, successionErrorMessage } from "./succession-view.ts";

describe("resignMode", () => {
  it("lets a co-owner resign directly while another owner remains", () => {
    expect(resignMode({ activeOwnerCount: 2, hasPendingSuccession: false })).toBe("direct");
  });

  it("makes the last owner choose a successor instead of resigning", () => {
    expect(resignMode({ activeOwnerCount: 1, hasPendingSuccession: false })).toBe("succession");
  });

  it("offers no Resign while a hand-over waits for an answer", () => {
    expect(resignMode({ activeOwnerCount: 1, hasPendingSuccession: true })).toBe("pending");
    expect(resignMode({ activeOwnerCount: 2, hasPendingSuccession: true })).toBe("pending");
  });
});

describe("successionErrorMessage", () => {
  it("explains every refusal the database gives in plain words", () => {
    for (const code of [
      "FORBIDDEN",
      "NOT_FOUND",
      "NOT_PENDING",
      "COOWNER_PRESENT",
      "SUCCESSION_PENDING",
      "SUCCESSOR_SELF",
      "SUCCESSOR_NOT_ELIGIBLE",
      "SUCCESSOR_NOT_VERIFIED",
      "SUCCESSOR_IS_SECOND_APPROVER",
      "OUTGOING_NO_LONGER_OWNER",
      "SUCCESSION_EXPIRED",
      "NOT_ALLOWED",
      "INVALID_INPUT",
    ]) {
      expect(successionErrorMessage(code)).not.toBe(successionErrorMessage("SOMETHING_ELSE"));
    }
    expect(successionErrorMessage("SUCCESSOR_NOT_VERIFIED")).toMatch(/confirmed email/);
    expect(successionErrorMessage("SUCCESSION_EXPIRED")).toMatch(/expired/);
  });

  it("never leaks a raw code or database text", () => {
    expect(successionErrorMessage("23505")).toBe("The hand-over could not be completed. Reload and try again.");
  });
});
