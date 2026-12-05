/**
 * fundraising.ts — pure helpers for the contributor-facing collection page:
 * fundraiser progress, one-tap donation amounts, "when" labels for donation
 * activity, and the bounds of a quantity selector.
 *
 * Client-safe. Money stays integer kobo (bigint) throughout; nothing here
 * parses a typed amount — that is `@kolekto/domain`'s `fromNaira` (ADR 0003),
 * and the server re-derives every amount before a payment starts.
 */

/** The one-tap amounts a fundraiser offers when the host has not set their own, in kobo. ₦5k–₦100k. */
export const DEFAULT_DONATION_PRESETS_KOBO: readonly bigint[] = [500_000n, 1_000_000n, 2_000_000n, 5_000_000n, 10_000_000n];

/**
 * Whole percent of the target reached, floored, never negative. Can exceed
 * 100 — the caller caps the bar's width, not the number. Null when there is
 * no usable target.
 */
export function progressPercent(raisedKobo: bigint, targetKobo: bigint | null): number | null {
  if (targetKobo === null || targetKobo <= 0n) return null;
  if (raisedKobo <= 0n) return 0;
  return Number((raisedKobo * 100n) / targetKobo); // invariant-allow: whole-number percentage from exact bigint division, not a money value
}

/** How wide the bar is drawn: 0–100, with a sliver for any non-zero amount so a first gift is visible. */
export function progressBarWidth(percent: number | null, raisedKobo: bigint): number {
  if (percent === null) return 0;
  if (percent >= 100) return 100;
  if (raisedKobo > 0n && percent < 2) return 2;
  return Math.max(0, percent);
}

/** What is still needed to reach the target; null once it is reached or when there is no target. */
export function remainingToTarget(raisedKobo: bigint, targetKobo: bigint | null): bigint | null {
  if (targetKobo === null || targetKobo <= 0n) return null;
  const left = targetKobo - raisedKobo;
  return left > 0n ? left : null;
}

/**
 * The one-tap amounts to offer, in kobo. The host's own suggestions win when
 * there are any. Otherwise the defaults, keeping only those inside the
 * collection's min/max; if that leaves nothing, the minimum itself.
 */
export function donationPresets(options: {
  hostSuggestionsKobo: readonly bigint[];
  minKobo: bigint | null;
  maxKobo: bigint | null;
  useDefaults: boolean;
}): bigint[] {
  const { hostSuggestionsKobo, minKobo, maxKobo, useDefaults } = options;
  const inRange = (value: bigint): boolean =>
    value > 0n && (minKobo === null || value >= minKobo) && (maxKobo === null || value <= maxKobo);
  if (hostSuggestionsKobo.length > 0) return hostSuggestionsKobo.filter(inRange);
  if (!useDefaults) return [];
  const kept = DEFAULT_DONATION_PRESETS_KOBO.filter(inRange);
  if (kept.length > 0) return [...kept];
  return minKobo !== null && minKobo > 0n ? [minKobo] : [];
}

const LAGOS_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" });

function lagosDayNumber(at: Date): number {
  const [year, month, day] = LAGOS_DAY.format(at).split("-").map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** "Today", "Yesterday", "3 days ago", or "5 Nov 2026" — by Lagos calendar day. */
export function relativeDay(at: Date, now: Date): string {
  const days = lagosDayNumber(now) - lagosDayNumber(at);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return at.toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });
}

/**
 * The largest quantity a contributor may pick for one tier or item: the
 * per-order limit, what is left in stock, and the hard ceiling of 1000 a
 * payment line accepts — whichever is smallest. 0 means it cannot be chosen.
 */
export function quantityCeiling(perOrderLimit: number | null, remaining: number | null): number {
  let ceiling = 1000;
  if (perOrderLimit !== null) ceiling = Math.min(ceiling, perOrderLimit);
  if (remaining !== null) ceiling = Math.min(ceiling, remaining);
  return Math.max(0, Math.floor(ceiling));
}

/** A quantity forced into [min, max]. A non-number becomes `min`. */
export function clampQuantity(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(Math.floor(value), min), Math.max(min, max));
}

/** Initials for a donor badge: "Ada O." → "AO", anonymous → null. */
export function donorInitials(displayName: string | null): string | null {
  if (!displayName) return null;
  const letters = displayName
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, "")[0] ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .join("");
  return letters ? letters.toUpperCase() : null;
}
