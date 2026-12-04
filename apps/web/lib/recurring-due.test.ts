import { describe, expect, it } from "vitest";

import { describePublicDue } from "./recurring-due.ts";

const monthly = { frequency: "monthly" as const, interval: 1, dueAfterDays: 9, startsOn: "2026-10-01", endsOn: null, periodCount: null };

describe("describePublicDue", () => {
  it("names the due day and the next due date instead of an offset", () => {
    expect(describePublicDue(monthly, "2026-12-02")).toEqual({ rule: "On the 10th of each month", next: "10 Dec 2026" });
  });

  it("counts a period due today as next", () => {
    expect(describePublicDue(monthly, "2026-12-10").next).toBe("10 Dec 2026");
    expect(describePublicDue(monthly, "2026-12-11").next).toBe("10 Jan 2027");
  });

  it("gives the first due date before the plan starts", () => {
    expect(describePublicDue({ ...monthly, startsOn: "2027-03-01" }, "2026-12-02").next).toBe("10 Mar 2027");
  });

  it("has no next date once the plan's last period is past", () => {
    expect(describePublicDue({ ...monthly, periodCount: 2 }, "2026-12-02")).toEqual({ rule: "On the 10th of each month", next: null });
    expect(describePublicDue({ ...monthly, endsOn: "2026-11-30" }, "2026-12-02").next).toBeNull();
  });

  it("names the weekday on a weekly plan", () => {
    // 2026-11-30 is a Monday; due 4 days later is a Friday.
    const weekly = { ...monthly, frequency: "weekly" as const, dueAfterDays: 4, startsOn: "2026-11-30" };
    expect(describePublicDue(weekly, "2026-12-02")).toEqual({ rule: "Every Friday", next: "4 Dec 2026" });
  });

  it("an opened period keeps its own due date after the plan was edited", () => {
    // Plan edited to due 14 days after start; December opened earlier, due on the 10th.
    const edited = { ...monthly, dueAfterDays: 14, nextOpenDueOn: "2026-12-10", lastOpenedOn: "2027-01-01" };
    expect(describePublicDue(edited, "2026-12-02")).toEqual({ rule: "On the 15th of each month", next: "10 Dec 2026" });
  });

  it("after the opened periods, the next due date follows the current plan", () => {
    // Every opened period (to January) is past due; February is the first not opened yet.
    const edited = { ...monthly, dueAfterDays: 14, nextOpenDueOn: null, lastOpenedOn: "2027-01-01" };
    expect(describePublicDue(edited, "2027-01-20").next).toBe("15 Feb 2027");
  });

  it("keeps the old wording without a start date", () => {
    expect(describePublicDue({ ...monthly, startsOn: null }, "2026-12-02")).toEqual({
      rule: "9 days after each period starts",
      next: null,
    });
    expect(describePublicDue({ ...monthly, startsOn: undefined, dueAfterDays: 0 }, "2026-12-02").rule).toBe("When each period starts");
  });

  it("falls back on a malformed start date", () => {
    expect(describePublicDue({ ...monthly, startsOn: "not-a-date" }, "2026-12-02")).toEqual({
      rule: "9 days after each period starts",
      next: null,
    });
  });
});
