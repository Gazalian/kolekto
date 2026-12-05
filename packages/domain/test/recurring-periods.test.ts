import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  addMonths,
  describeDueDate,
  describeFrequency,
  describePlanEnd,
  periodKey,
  periodLabel,
  planPeriod,
  planPeriods,
  shortestPeriodDays,
  unpaidPeriodState,
  type RecurrencePlan,
} from "../src/recurring-periods.ts";

const monthly: RecurrencePlan = {
  frequency: "monthly",
  intervalCount: 1,
  startsOn: "2027-01-01",
  dueAfterDays: 4,
  graceDays: 3,
  endsOn: null,
  periodCount: 12,
};

describe("addMonths clamps like Postgres", () => {
  it("31 Jan + 1 month is 28 Feb, + 2 months is 31 Mar", () => {
    assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
    assert.equal(addMonths("2027-01-31", 2), "2027-03-31");
    assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
    assert.equal(addMonths("2027-11-15", 3), "2028-02-15");
  });
});

describe("planPeriods", () => {
  it("a monthly plan from 1 Jan: calendar months, due on the 5th, overdue after the 8th", () => {
    const periods = planPeriods(monthly, 20);
    assert.equal(periods.length, 12);
    assert.deepEqual(periods[0], {
      index: 0,
      key: "2027-01",
      start: "2027-01-01",
      end: "2027-01-31",
      dueOn: "2027-01-05",
      overdueAfter: "2027-01-08",
      label: "January 2027",
    });
    assert.equal(periods[1]!.end, "2027-02-28");
    assert.equal(periods[11]!.key, "2027-12");
    assert.equal(periods[11]!.label, "December 2027");
  });

  it("does not drift from the 31st", () => {
    const plan = { ...monthly, startsOn: "2027-01-31", periodCount: 4 };
    assert.deepEqual(
      planPeriods(plan, 10).map((p) => p.start),
      ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"],
    );
    assert.equal(planPeriod(plan, 0).end, "2027-02-27");
    assert.equal(planPeriod(plan, 0).label, "31 Jan – 27 Feb 2027");
  });

  it("weekly keys are ISO weeks and labels say the week", () => {
    const plan: RecurrencePlan = { ...monthly, frequency: "weekly", startsOn: "2027-01-04", dueAfterDays: 4, periodCount: null };
    const [first, second] = planPeriods(plan, 2);
    assert.equal(first!.key, "2027-W01");
    assert.equal(first!.end, "2027-01-10");
    assert.equal(first!.label, "Week of 4 Jan 2027");
    assert.equal(second!.key, "2027-W02");
    // ISO year differs from the calendar year at the turn of the year.
    assert.equal(periodKey("weekly", "2027-01-01"), "2026-W53");
  });

  it("ends with the last period that starts on or before endsOn", () => {
    const plan = { ...monthly, periodCount: null, endsOn: "2027-03-15" };
    assert.deepEqual(planPeriods(plan, 10).map((p) => p.key), ["2027-01", "2027-02", "2027-03"]);
  });

  it("an open-ended plan is limited only by the caller", () => {
    assert.equal(planPeriods({ ...monthly, periodCount: null }, 30).length, 30);
  });

  it("quarterly and yearly labels", () => {
    assert.equal(periodLabel({ frequency: "quarterly", intervalCount: 1 }, "2027-04-01", "2027-06-30"), "Q2 2027");
    assert.equal(periodKey("quarterly", "2027-04-01"), "2027-Q2");
    assert.equal(periodLabel({ frequency: "yearly", intervalCount: 1 }, "2027-01-01", "2027-12-31"), "2027");
    assert.equal(periodLabel({ frequency: "monthly", intervalCount: 2 }, "2027-01-01", "2027-02-28"), "1 Jan – 28 Feb 2027");
  });
});

describe("unpaidPeriodState", () => {
  const january = planPeriod(monthly, 0);
  it("not yet due before the period starts", () => assert.equal(unpaidPeriodState(january, "2026-12-31"), "not_yet_due"));
  it("due through the grace period", () => {
    assert.equal(unpaidPeriodState(january, "2027-01-01"), "due");
    assert.equal(unpaidPeriodState(january, "2027-01-08"), "due");
  });
  it("overdue from the day after due + grace", () => assert.equal(unpaidPeriodState(january, "2027-01-09"), "overdue"));
});

describe("descriptions", () => {
  it("frequency", () => {
    assert.equal(describeFrequency(monthly), "every month");
    assert.equal(describeFrequency({ frequency: "weekly", intervalCount: 2 }), "every 2 weeks");
  });
  it("due date", () => {
    assert.equal(describeDueDate(monthly), "on the 5th of each month");
    assert.equal(describeDueDate({ ...monthly, frequency: "weekly", startsOn: "2027-01-04" }), "every Friday");
    assert.equal(describeDueDate({ ...monthly, startsOn: "2027-01-31", dueAfterDays: 0 }), "on the first day of each period");
    assert.equal(describeDueDate({ ...monthly, startsOn: "2027-01-31", dueAfterDays: 3 }), "3 days after each period starts");
  });
  it("plan end", () => {
    assert.equal(describePlanEnd(monthly), "12 payments, the last for December 2027");
    assert.equal(describePlanEnd({ ...monthly, periodCount: null }), "Runs until you stop it");
    assert.equal(describePlanEnd({ ...monthly, periodCount: null, endsOn: "2027-06-30" }), "6 payments, the last for June 2027");
  });
  it("shortest period", () => {
    assert.equal(shortestPeriodDays({ frequency: "weekly", intervalCount: 2 }), 14);
    assert.equal(shortestPeriodDays({ frequency: "monthly", intervalCount: 1 }), 28);
  });
});
