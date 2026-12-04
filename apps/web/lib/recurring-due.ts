/**
 * recurring-due.ts — when a recurring collection's payments are due, as the
 * public page says it (20261204100300).
 *
 * "9 days after each period starts" left a contributor to work out the date.
 * With the plan's start known, the page names the rule the way the organiser
 * wizard does ("on the 10th of each month") and the next due date as a Lagos
 * calendar date. The arithmetic is packages/domain recurring-periods.ts, the
 * same one the wizard and the period rows use. Without a start date (an older
 * reader) the old wording stays.
 *
 * An opened period keeps its own due date when the plan is edited
 * (20261202100000), so the next due date comes from the database when an
 * opened period is still ahead; the plan is used only for periods not opened
 * yet. A due date lies inside its own period, so an opened period's due date
 * always comes before an unopened one's.
 */

import {
  describeDueDate,
  formatPeriodDate,
  periodWithinPlan,
  planPeriod,
  type RecurrenceFrequencyKey,
  type RecurrencePlan,
} from "@kolekto/domain";

export interface PublicRecurrence {
  frequency: RecurrenceFrequencyKey | null | undefined;
  interval: number | null | undefined;
  dueAfterDays: number;
  startsOn: string | null | undefined;
  endsOn: string | null | undefined;
  periodCount: number | null | undefined;
  /** The earliest due date of an opened period on or after today, from the database. Wins over the plan. */
  nextOpenDueOn?: string | null | undefined;
  /** The start of the latest opened period: only later periods are worked out from the plan. */
  lastOpenedOn?: string | null | undefined;
}

/** Periods looked at for the next due date: about ten years of weekly periods. */
const MAX_PERIODS = 520;

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * `rule`: when each payment is due. `next`: the next due date on or after
 * `today` (a Lagos `YYYY-MM-DD`), "10 Dec 2026"; null when the plan has no
 * payment left or the start is unknown.
 */
export function describePublicDue(recurrence: PublicRecurrence, today: string): { rule: string; next: string | null } {
  const fallback =
    recurrence.dueAfterDays === 0
      ? "When each period starts"
      : `${recurrence.dueAfterDays} day${recurrence.dueAfterDays === 1 ? "" : "s"} after each period starts`;
  if (!recurrence.startsOn) return { rule: fallback, next: null };

  const plan: RecurrencePlan = {
    frequency: recurrence.frequency ?? "monthly",
    intervalCount: recurrence.interval ?? 1,
    startsOn: recurrence.startsOn,
    dueAfterDays: recurrence.dueAfterDays,
    graceDays: 0,
    endsOn: recurrence.endsOn ?? null,
    periodCount: recurrence.periodCount ?? null,
  };
  try {
    const rule = sentence(describeDueDate(plan));
    if (recurrence.nextOpenDueOn && recurrence.nextOpenDueOn >= today) {
      return { rule, next: formatPeriodDate(recurrence.nextOpenDueOn) };
    }
    let next: string | null = null;
    for (let index = 0; index < MAX_PERIODS && periodWithinPlan(plan, index); index += 1) {
      const period = planPeriod(plan, index);
      if (recurrence.lastOpenedOn && period.start <= recurrence.lastOpenedOn) continue;
      if (period.dueOn >= today) {
        next = formatPeriodDate(period.dueOn);
        break;
      }
    }
    return { rule, next };
  } catch {
    // A malformed date from an old row: say what is certain, nothing more.
    return { rule: fallback, next: null };
  }
}
