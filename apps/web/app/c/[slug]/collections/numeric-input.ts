/**
 * Whole-number fields — stock, limits, counts — as a host types them.
 *
 * `inputMode="numeric"` only chooses a phone keyboard; a desktop browser, a
 * paste or an autofill still puts "ten", "1.5" or "-3" in the box, and
 * `Number()` on that sends NaN or a fraction to the server, which refused it
 * with a message about types. These helpers keep a field to digits as it is
 * typed or pasted, and say plainly what is wrong with a value before it is
 * saved. The server schemas (`@kolekto/validation`) and the table CHECKs are
 * still the authority; the ranges here restate them.
 *
 * Amounts are NOT whole numbers and do not use this: see AmountField.
 */

export interface IntegerRange {
  readonly min: number;
  readonly max: number;
}

/**
 * The ranges each quantity field accepts. Each one mirrors a schema in
 * packages/validation/src/collection.ts and a CHECK on its table.
 */
export const QUANTITY_RANGES = {
  /** collection_tiers.quantity_limit > 0 */
  tierQuantity: { min: 1, max: 1_000_000 },
  /** collection_tiers.per_order_limit > 0; checkout takes at most 1000 of one line. */
  tierPerOrder: { min: 1, max: 1000 },
  /** collection_items.quantity_available >= 0 */
  itemQuantity: { min: 0, max: 1_000_000 },
  /** collection_items.max_per_order > 0 */
  itemPerOrder: { min: 1, max: 1000 },
  /** collection_recurrences.interval_count between 1 and 12 */
  recurrenceInterval: { min: 1, max: 12 },
  /** collection_recurrences.due_after_days between 0 and 180 */
  recurrenceDueDays: { min: 0, max: 180 },
  /** collection_code_settings.digits */
  referenceDigits: { min: 1, max: 8 },
  referenceStart: { min: 1, max: 99_999_999 },
} as const satisfies Record<string, IntegerRange>;

/** The most digits any of these fields can need. Anything longer is a mistake, not a quantity. */
const MAX_DIGITS = 9;

/**
 * Keeps the digits of what was typed or pasted. `rejected` is true when
 * anything else was dropped, so the field can say why the letter vanished.
 * Leading zeros are kept while typing ("0" then "05" is a person mid-edit);
 * `integerProblem` and `toInteger` read the value numerically.
 */
export function digitsOnly(raw: string): { value: string; rejected: boolean } {
  const value = raw.replace(/\D+/g, "").slice(0, MAX_DIGITS);
  const rejected = value.length !== raw.replace(/\s+/g, "").length;
  return { value, rejected };
}

/**
 * Why a whole-number field's value would be refused, or undefined when it is
 * fine. Blank is fine unless `required`: an empty limit means "no limit".
 */
export function integerProblem(
  value: string | undefined,
  range: IntegerRange,
  options: { required?: boolean } = {},
): string | undefined {
  const text = (value ?? "").trim();
  if (text === "") return options.required ? "Enter a number." : undefined;
  if (!/^\d+$/.test(text)) return "Use whole numbers only — no letters, symbols or decimals.";
  const number = Number(text);
  if (number < range.min) return range.min === 1 ? "Must be at least 1." : `Must be at least ${range.min}.`;
  if (number > range.max) return `Must be ${range.max.toLocaleString("en-NG")} or less.`;
  return undefined;
}

/** The number to send, or undefined for a blank field. Call only on a value `integerProblem` accepted. */
export function toInteger(value: string | undefined): number | undefined {
  const text = (value ?? "").trim();
  return text === "" ? undefined : Number(text);
}
