/**
 * recurring-periods.ts — the payment periods of a recurring collection.
 *
 * A recurring plan ("₦5,000 every month from 1 January 2027") produces
 * periods. Each period has a start, an end, a due date and a stable key
 * (`2027-01`, `2027-Q1`, `2027-W02`, `2027`) that obligations, payments and
 * reminders are filed under.
 *
 * The database is the source of truth: `app.recurring_period_bounds` computes
 * the same thing in SQL, and `app.open_due_collection_cycles` stores each
 * period as a `collection_cycles` row when it starts. This module exists so the
 * creation wizard can preview the schedule before anything is saved, and its
 * tests pin the rules the SQL mirrors:
 *
 *   · Period n starts at `startsOn + n × step`, computed from the first start
 *     every time (never from the previous period), so a plan that starts on
 *     the 31st does not drift: 31 Jan, 28 Feb, 31 Mar, 30 Apr …
 *     Month arithmetic clamps to the end of a shorter month, as Postgres does.
 *   · A period ends the day before the next one starts.
 *   · The due date is `start + dueAfterDays`. A payment is overdue from the
 *     day after `due + graceDays` (Lagos calendar dates).
 *   · A plan ends after `periodCount` periods, or with the last period that
 *     starts on or before `endsOn`, or never.
 *
 * Dates are `YYYY-MM-DD` strings (Lagos calendar dates). No clock is read
 * here: the caller passes `today`.
 */

export type RecurrenceFrequencyKey = "weekly" | "monthly" | "quarterly" | "yearly";

export interface RecurrencePlan {
  readonly frequency: RecurrenceFrequencyKey;
  /** Every 1, every 2 … of `frequency`. 1–12. */
  readonly intervalCount: number;
  /** The first period's start, `YYYY-MM-DD`. */
  readonly startsOn: string;
  /** Days after a period starts that its payment is due. 0 = due on the first day. */
  readonly dueAfterDays: number;
  /** Days after the due date before a payment counts as overdue. */
  readonly graceDays: number;
  /** The last period is the last one starting on or before this date. Null = no end date. */
  readonly endsOn: string | null;
  /** How many periods the plan runs for. Null = no fixed number. */
  readonly periodCount: number | null;
}

export interface PlannedPeriod {
  /** 0-based position in the plan. */
  readonly index: number;
  readonly key: string;
  readonly start: string;
  readonly end: string;
  readonly dueOn: string;
  /** The last date a payment still counts as on time (due date plus grace). */
  readonly overdueAfter: string;
  readonly label: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Parses `YYYY-MM-DD` into a UTC-midnight Date. Throws on anything else. */
function parse(date: string): Date {
  const match = ISO_DATE.exec(date);
  if (!match) throw new Error(`not a date: ${date}`);
  const value = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (value.toISOString().slice(0, 10) !== date) throw new Error(`not a date: ${date}`);
  return value;
}

function format(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isIsoDate(value: string): boolean {
  try {
    parse(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(date: string, days: number): string {
  const value = parse(date);
  value.setUTCDate(value.getUTCDate() + days);
  return format(value);
}

/** Adds months the way Postgres `date + interval 'n months'` does: the day is clamped to the target month's end. */
export function addMonths(date: string, months: number): string {
  const value = parse(date);
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth() + months;
  const targetYear = year + Math.floor(month / 12);
  const targetMonth = ((month % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  return format(new Date(Date.UTC(targetYear, targetMonth, Math.min(value.getUTCDate(), lastDay))));
}

/** Months per step, or null for a weekly plan. */
function stepMonths(plan: Pick<RecurrencePlan, "frequency" | "intervalCount">): number | null {
  switch (plan.frequency) {
    case "weekly":
      return null;
    case "monthly":
      return plan.intervalCount;
    case "quarterly":
      return plan.intervalCount * 3;
    case "yearly":
      return plan.intervalCount * 12;
  }
}

/** The start of period `index` (0-based), always counted from the plan's first start. */
export function periodStart(plan: Pick<RecurrencePlan, "frequency" | "intervalCount" | "startsOn">, index: number): string {
  const months = stepMonths(plan);
  return months === null ? addDays(plan.startsOn, index * 7 * plan.intervalCount) : addMonths(plan.startsOn, index * months);
}

/** ISO 8601 week-numbering year and week, as Postgres `to_char(…, 'IYYY-"W"IW')`. */
function isoWeek(date: string): { year: number; week: number } {
  const value = parse(date);
  const day = value.getUTCDay() || 7;
  value.setUTCDate(value.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(value.getUTCFullYear(), 0, 1);
  return { year: value.getUTCFullYear(), week: Math.ceil(((value.getTime() - yearStart) / 86_400_000 + 1) / 7) };
}

/** The key a period is filed under. Mirrors `app.recurring_period_key`. */
export function periodKey(frequency: RecurrenceFrequencyKey, start: string): string {
  const value = parse(start);
  const year = value.getUTCFullYear();
  const month = value.getUTCMonth();
  switch (frequency) {
    case "weekly": {
      const { year: isoYear, week } = isoWeek(start);
      return `${isoYear}-W${String(week).padStart(2, "0")}`;
    }
    case "monthly":
      return `${year}-${String(month + 1).padStart(2, "0")}`;
    case "quarterly":
      return `${year}-Q${Math.floor(month / 3) + 1}`;
    case "yearly":
      return String(year);
  }
}

/** "4 Jan 2027" */
export function formatPeriodDate(date: string): string {
  const value = parse(date);
  return `${value.getUTCDate()} ${MONTHS[value.getUTCMonth()]} ${value.getUTCFullYear()}`;
}

/**
 * What a person calls a period. Mirrors `app.recurring_period_label`.
 * "January 2027", "Q1 2027", "2027", "Week of 4 Jan 2027", or a date range
 * when the period is not a whole calendar month, quarter or year.
 */
export function periodLabel(
  plan: Pick<RecurrencePlan, "frequency" | "intervalCount">,
  start: string,
  end: string,
): string {
  const s = parse(start);
  const e = parse(end);
  const firstOfMonth = s.getUTCDate() === 1;
  const nextDay = parse(addDays(end, 1));
  const endsAtMonthEnd = nextDay.getUTCDate() === 1;
  if (plan.intervalCount === 1 && firstOfMonth && endsAtMonthEnd) {
    if (plan.frequency === "monthly") return `${MONTHS_LONG[s.getUTCMonth()]} ${s.getUTCFullYear()}`;
    if (plan.frequency === "quarterly" && s.getUTCMonth() % 3 === 0) {
      return `Q${s.getUTCMonth() / 3 + 1} ${s.getUTCFullYear()}`;
    }
    if (plan.frequency === "yearly" && s.getUTCMonth() === 0) return String(s.getUTCFullYear());
  }
  if (plan.frequency === "weekly" && plan.intervalCount === 1) return `Week of ${formatPeriodDate(start)}`;
  const sameYear = s.getUTCFullYear() === e.getUTCFullYear();
  const left = sameYear ? `${s.getUTCDate()} ${MONTHS[s.getUTCMonth()]}` : formatPeriodDate(start);
  return `${left} – ${formatPeriodDate(end)}`;
}

/** Whether period `index` is part of the plan, given how the plan ends. */
export function periodWithinPlan(plan: RecurrencePlan, index: number): boolean {
  if (index < 0) return false;
  if (plan.periodCount !== null && index >= plan.periodCount) return false;
  if (plan.endsOn !== null && periodStart(plan, index) > plan.endsOn) return false;
  return true;
}

export function planPeriod(plan: RecurrencePlan, index: number): PlannedPeriod {
  const start = periodStart(plan, index);
  const end = addDays(periodStart(plan, index + 1), -1);
  const dueOn = addDays(start, plan.dueAfterDays);
  return {
    index,
    key: periodKey(plan.frequency, start),
    start,
    end,
    dueOn,
    overdueAfter: addDays(dueOn, plan.graceDays),
    label: periodLabel(plan, start, end),
  };
}

/** The first `limit` periods of the plan (fewer when the plan ends sooner). */
export function planPeriods(plan: RecurrencePlan, limit: number): PlannedPeriod[] {
  const periods: PlannedPeriod[] = [];
  for (let index = 0; index < limit && periodWithinPlan(plan, index); index += 1) {
    periods.push(planPeriod(plan, index));
  }
  return periods;
}

/** The shortest a period of this plan can be, in days — the due offset has to fit inside it. */
export function shortestPeriodDays(plan: Pick<RecurrencePlan, "frequency" | "intervalCount">): number {
  const months = stepMonths(plan);
  return months === null ? 7 * plan.intervalCount : 28 * months;
}

export type PeriodPaymentState = "not_yet_due" | "due" | "overdue";

/**
 * Where an unpaid period stands on `today` (a Lagos date). Paid, exempt and
 * pending states come from payment records, never from dates, so they are not
 * decided here.
 */
export function unpaidPeriodState(period: Pick<PlannedPeriod, "start" | "overdueAfter">, today: string): PeriodPaymentState {
  if (today < period.start) return "not_yet_due";
  if (today > period.overdueAfter) return "overdue";
  return "due";
}

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

/** "every month", "every 2 weeks", "every quarter", "every year". */
export function describeFrequency(plan: Pick<RecurrencePlan, "frequency" | "intervalCount">): string {
  const unit = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" }[plan.frequency];
  return plan.intervalCount === 1 ? `every ${unit}` : `every ${plan.intervalCount} ${unit}s`;
}

/**
 * When each payment is due, in words.
 * "on the 5th of each month", "every Friday", "on the first day of each period",
 * "4 days after each period starts".
 */
export function describeDueDate(plan: Pick<RecurrencePlan, "frequency" | "intervalCount" | "startsOn" | "dueAfterDays">): string {
  const first = addDays(plan.startsOn, plan.dueAfterDays);
  const day = parse(first).getUTCDate();
  const startDay = parse(plan.startsOn).getUTCDate();
  if (plan.frequency === "weekly" && plan.intervalCount === 1) return `every ${WEEKDAYS[parse(first).getUTCDay()]}`;
  if (plan.frequency !== "weekly" && startDay + plan.dueAfterDays <= 28) {
    const unit = plan.frequency === "monthly" && plan.intervalCount === 1 ? "each month" : "the period's first month";
    return `on the ${ordinal(day)} of ${unit}`;
  }
  if (plan.dueAfterDays === 0) return "on the first day of each period";
  return `${plan.dueAfterDays} day${plan.dueAfterDays === 1 ? "" : "s"} after each period starts`;
}

/** "Runs until you stop it", "12 payments, the last for December 2027", "Ends with the period starting on or before 31 Dec 2027". */
export function describePlanEnd(plan: RecurrencePlan): string {
  if (plan.periodCount !== null) {
    const last = planPeriod(plan, plan.periodCount - 1);
    return `${plan.periodCount} payment${plan.periodCount === 1 ? "" : "s"}, the last for ${last.label}`;
  }
  if (plan.endsOn !== null) {
    const periods = planPeriods(plan, 1000);
    const last = periods[periods.length - 1];
    return last
      ? `${periods.length} payment${periods.length === 1 ? "" : "s"}, the last for ${last.label}`
      : "No payment period starts before the end date";
  }
  return "Runs until you stop it";
}
