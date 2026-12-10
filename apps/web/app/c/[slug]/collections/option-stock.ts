/**
 * What Settings says beside a published option or item about its stock
 * (20261213100000).
 *
 * Display and early warning only. The database checks the same floor under a
 * row lock when the list is saved (app.set_collection_tiers / _items), so a
 * figure that is a moment stale can never let a quantity go below what has
 * been sold.
 */
export interface OptionStock {
  /** Units on applied contributions. */
  readonly sold: number;
  /** Units a checkout in progress is holding right now. */
  readonly held: number;
}

/** The lowest total a quantity may be set to: everything sold, plus everything a checkout holds. */
export function quantityFloor(stock: OptionStock | undefined): number {
  return stock ? stock.sold + stock.held : 0;
}

function parseLimit(text: string | undefined): number | null {
  const trimmed = (text ?? "").trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isInteger(value) ? value : null;
}

/** Why a typed quantity cannot be saved, in words an organiser can act on — or null if it can. */
export function quantityProblem(limitText: string | undefined, stock: OptionStock | undefined): string | null {
  const limit = parseLimit(limitText);
  if (limit === null || !stock) return null;
  const floor = quantityFloor(stock);
  if (limit >= floor) return null;
  return stock.held > 0
    ? `At least ${floor}: ${stock.sold} sold and ${stock.held} in checkout right now.`
    : `At least ${stock.sold}: that many have already been sold.`;
}

/** "20 sold · 1 in checkout · 59 left of 80", or "3 sold · no limit". */
export function stockLine(limitText: string | undefined, stock: OptionStock): string {
  const parts = [`${stock.sold} sold`];
  if (stock.held > 0) parts.push(`${stock.held} in checkout`);
  const limit = parseLimit(limitText);
  parts.push(limit === null ? "no limit" : `${Math.max(limit - quantityFloor(stock), 0)} left of ${limit}`);
  return parts.join(" · ");
}

/**
 * Whether the row may be deleted. Anything sold or held is kept for the
 * record and can only be taken off sale. (The database also keeps a row that
 * a failed checkout once named, and says so if asked to remove it.)
 */
export function canRemoveOption(stock: OptionStock | undefined): boolean {
  return !stock || (stock.sold === 0 && stock.held === 0);
}
