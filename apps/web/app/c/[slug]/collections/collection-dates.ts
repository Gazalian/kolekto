import { isCalendarDate, lagosCalendarDate } from "@kolekto/domain";

/**
 * A collection's opening and closing dates as the forms hold them: a Lagos
 * calendar date, "YYYY-MM-DD", with no time of day (D-29). The database
 * stores instants (`starts_at` 00:00 Lagos, `deadline_at` 23:59:59 Lagos —
 * see `openingInstant` / `closingInstant` in @kolekto/domain); these turn
 * them back into the date a host chose, in Lagos, whatever zone the browser
 * or server is in.
 */

/** Today's date in Lagos, YYYY-MM-DD. */
export function lagosToday(now: Date = new Date()): string {
  return lagosCalendarDate(now);
}

/**
 * A stored `starts_at` / `deadline_at` back into a date input's value.
 * Collections saved before date-only inputs carry a time of day; their Lagos
 * calendar date is exactly what the payment window has always enforced
 * (`app.collection_window_state`), so nothing about when they open or close
 * changes by reading them this way.
 */
export function dateInputFromTimestamp(value: string | Date | null | undefined): string {
  if (!value) return "";
  const at = value instanceof Date ? value : new Date(value);
  return Number.isNaN(at.getTime()) ? "" : lagosCalendarDate(at);
}

export { isCalendarDate };
