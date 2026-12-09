/**
 * Sales per tier or item, for the Overview: what each option has sold,
 * against its limit when it has one.
 *
 * Plain functions with no I/O. The counts come from the database
 * (`getCollectionOptionSales`: applied contributions only, matched by id);
 * this module only pairs them with the collection's own configuration,
 * decides what is worth showing, and words it for the kind of collection.
 * Amounts stay kobo strings and are never added or converted here.
 */

import type { AmountModel, CollectionCategory } from "@kolekto/db";

/** One option's sales as the browser receives them. Serializable: kobo is a string. */
export interface OptionSalesInput {
  tierId: string | null;
  itemId: string | null;
  unitsSold: number;
  paymentCount: number;
  amountKobo: string;
}

/** The parts of a tier or item this view needs. `limit` is quantity_limit / quantity_available. */
export interface OptionConfig {
  id: string;
  name: string;
  hidden: boolean;
  sortOrder: number;
  limit: number | null;
}

export interface OptionSalesRow {
  id: string;
  name: string;
  hidden: boolean;
  unitsSold: number;
  paymentCount: number;
  amountKobo: string;
  /** Null when the option is unlimited: no stock is invented. */
  limit: number | null;
  remaining: number | null;
  /** Whole percent sold, rounded down so "100%" only ever means sold out. Null when unlimited. */
  percentSold: number | null;
  soldOut: boolean;
}

export interface OptionSalesView {
  title: string;
  /** "ticket" / "unit" — what one quantity of an option is called here. */
  unit: { one: string; many: string };
  rows: OptionSalesRow[];
  totalUnits: number;
  /** At least one row has a limit, so a progress column means something. */
  anyLimited: boolean;
}

export function unitsText(count: number, unit: OptionSalesView["unit"]): string {
  return `${count.toLocaleString()} ${count === 1 ? unit.one : unit.many}`;
}

/**
 * The breakdown for a tier or item collection, or null for every other kind
 * (fixed, open, per-member: a payment there buys no named option, so there is
 * nothing to break down). Visible options are listed even with no sales;
 * a hidden option only when it sold something, since that money is real.
 */
export function buildOptionSales(input: {
  category: CollectionCategory;
  amountModel: AmountModel;
  options: readonly OptionConfig[];
  sales: readonly OptionSalesInput[];
}): OptionSalesView | null {
  const kind = input.amountModel === "tiers" ? "tier" : input.amountModel === "items" ? "item" : null;
  if (kind === null) return null;

  const salesById = new Map<string, OptionSalesInput>();
  for (const sale of input.sales) {
    const id = kind === "tier" ? sale.tierId : sale.itemId;
    if (id) salesById.set(id, sale);
  }

  const known = new Set(input.options.map((option) => option.id));
  const ordered = [...input.options].sort((a, b) => a.sortOrder - b.sortOrder);
  const rows: OptionSalesRow[] = [];
  for (const option of ordered) {
    const sale = salesById.get(option.id);
    const unitsSold = sale?.unitsSold ?? 0;
    if (option.hidden && unitsSold === 0) continue;
    rows.push(toRow(option, sale));
  }
  // A sale whose option this page could not read. Foreign keys forbid
  // deleting a sold option, so this is defensive: shown, never dropped.
  for (const [id, sale] of salesById) {
    if (known.has(id)) continue;
    rows.push(toRow({ id, name: "Option no longer listed", hidden: true, sortOrder: Number.MAX_SAFE_INTEGER, limit: null }, sale));
  }

  if (rows.length === 0) return null;

  const isEvent = input.category === "event";
  return {
    title: isEvent ? "Ticket sales" : kind === "item" ? "Sales by item" : "Sales by option",
    unit: isEvent && kind === "tier" ? { one: "ticket", many: "tickets" } : { one: "unit", many: "units" },
    rows,
    totalUnits: rows.reduce((sum, row) => sum + row.unitsSold, 0),
    anyLimited: rows.some((row) => row.limit !== null),
  };
}

function toRow(option: OptionConfig, sale: OptionSalesInput | undefined): OptionSalesRow {
  const unitsSold = sale?.unitsSold ?? 0;
  const limit = option.limit;
  const soldOut = limit !== null && unitsSold >= limit;
  return {
    id: option.id,
    name: option.name,
    hidden: option.hidden,
    unitsSold,
    paymentCount: sale?.paymentCount ?? 0,
    amountKobo: sale?.amountKobo ?? "0",
    limit,
    // A limit lowered below what already sold leaves nothing, not a negative.
    remaining: limit === null ? null : Math.max(limit - unitsSold, 0),
    percentSold: limit === null ? null : limit <= 0 ? 100 : Math.floor((unitsSold * 100) / limit),
    soldOut,
  };
}
