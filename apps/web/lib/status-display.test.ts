import { describe, expect, it } from "vitest";
import { humanize, STATUS_MAPS, type StatusDomain, statusView, withdrawalView } from "./status-display.ts";

const TONES = new Set(["neutral", "success", "warning", "danger", "info"]);

describe("status-display: every status has a label, a tone and an icon", () => {
  for (const [domain, map] of Object.entries(STATUS_MAPS)) {
    for (const [value, view] of Object.entries(map)) {
      it(`${domain}.${value}`, () => {
        expect(view.label.length).toBeGreaterThan(0);
        // Sentence case, never a raw database value.
        expect(view.label).not.toMatch(/_/);
        expect(view.label.charAt(0)).toBe(view.label.charAt(0).toUpperCase());
        expect(TONES.has(view.tone)).toBe(true);
        expect(view.icon).toBeTruthy();
      });
    }
  }
});

describe("status-display: one meaning per tone", () => {
  it("green always means money came in or a thing is done", () => {
    expect(statusView("payment", "successful").tone).toBe("success");
    expect(statusView("obligation", "paid").tone).toBe("success");
    expect(statusView("withdrawal", "paid").tone).toBe("success");
  });

  it("waiting on a person or on time is pending (burnt orange), wherever it appears", () => {
    expect(statusView("payment", "pending").tone).toBe("warning");
    expect(statusView("obligation", "unpaid").tone).toBe("warning");
    expect(statusView("reminder", "unpaid").tone).toBe("warning");
    expect(statusView("member", "pending_approval").tone).toBe("warning");
  });

  it("exempt reads the same in obligations and reminders (D8)", () => {
    expect(statusView("obligation", "exempt").tone).toBe(statusView("reminder", "exempt").tone);
    expect(statusView("obligation", "exempt").tone).toBe("neutral");
  });

  it("being checked is info", () => {
    expect(statusView("payment", "under_review").tone).toBe("info");
    expect(statusView("bankAccount", "needs_review").tone).toBe("info");
    expect(statusView("personalCheck", "waiting").tone).toBe("info");
  });

  it("a suspended member is danger in the list and on the detail page (they disagreed before)", () => {
    expect(statusView("member", "suspended").tone).toBe("danger");
  });

  it("reads a recurring period the same way as everywhere else", () => {
    expect(statusView("period", "paid").tone).toBe("success");
    expect(statusView("period", "due").tone).toBe("warning");
    expect(statusView("period", "overdue").tone).toBe("danger");
    expect(statusView("period", "exempt").tone).toBe(statusView("obligation", "exempt").tone);
    expect(statusView("period", "review").tone).toBe("info");
  });

  it("keeps the labels the e2e suite asserts", () => {
    expect(statusView("obligation", "unpaid").label).toBe("Not yet paid");
    expect(statusView("collection", "active").label).toBe("Open");
  });
});

describe("status-display: unknown values degrade gracefully", () => {
  it("humanizes rather than printing a raw value (D7)", () => {
    const view = statusView("member" as StatusDomain, "some_new_status");
    expect(view.label).toBe("Some new status");
    expect(view.tone).toBe("neutral");
  });

  it("humanize", () => {
    expect(humanize("pending_approval")).toBe("Pending approval");
    expect(humanize("")).toBe("Unknown");
  });

  it("a withdrawal shows its approval stage until the transfer is queued", () => {
    expect(withdrawalView("awaiting_owner_approval", "requested").label).toBe("Waiting for administrator review");
    expect(withdrawalView(null, "paid").label).toBe("Paid out");
    expect(withdrawalView("done", "failed").tone).toBe("danger");
  });
});
