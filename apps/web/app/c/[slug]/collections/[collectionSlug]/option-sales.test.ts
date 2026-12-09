import { describe, expect, it } from "vitest";
import { buildOptionSales, unitsText, type OptionConfig, type OptionSalesInput } from "./option-sales.ts";

const standard: OptionConfig = { id: "t-standard", name: "Standard Package", hidden: false, sortOrder: 0, limit: 100 };
const premium: OptionConfig = { id: "t-premium", name: "Premium Package", hidden: false, sortOrder: 1, limit: 50 };
const vip: OptionConfig = { id: "t-vip", name: "VIP Package", hidden: false, sortOrder: 2, limit: 20 };
const open: OptionConfig = { id: "t-open", name: "Supporter", hidden: false, sortOrder: 3, limit: null };

const tierSale = (tierId: string, unitsSold: number, paymentCount: number, amountKobo: string): OptionSalesInput => ({
  tierId,
  itemId: null,
  unitsSold,
  paymentCount,
  amountKobo,
});

describe("buildOptionSales", () => {
  it("shows each package with its own units, limit, remaining, percent and revenue", () => {
    const view = buildOptionSales({
      category: "contribution",
      amountModel: "tiers",
      options: [vip, standard, premium],
      sales: [
        tierSale("t-standard", 35, 30, "3500000"),
        tierSale("t-premium", 20, 12, "20000000"),
        tierSale("t-vip", 12, 12, "24000000"),
      ],
    });
    expect(view?.title).toBe("Sales by option");
    expect(view?.unit).toEqual({ one: "unit", many: "units" });
    // The organiser's own order, not the order the rows arrived in.
    expect(view?.rows.map((row) => row.name)).toEqual(["Standard Package", "Premium Package", "VIP Package"]);
    expect(view?.rows[1]).toEqual({
      id: "t-premium",
      name: "Premium Package",
      hidden: false,
      unitsSold: 20,
      paymentCount: 12,
      amountKobo: "20000000",
      limit: 50,
      remaining: 30,
      percentSold: 40,
      soldOut: false,
    });
    expect(view?.totalUnits).toBe(67);
    expect(view?.anyLimited).toBe(true);
  });

  it("lists a package with no sales as zero, never leaves it out", () => {
    const view = buildOptionSales({
      category: "contribution",
      amountModel: "tiers",
      options: [standard, premium],
      sales: [tierSale("t-standard", 3, 3, "300000")],
    });
    expect(view?.rows[1]).toMatchObject({ name: "Premium Package", unitsSold: 0, paymentCount: 0, amountKobo: "0", remaining: 50, percentSold: 0, soldOut: false });
  });

  it("counts units, not payments: several units in one payment", () => {
    const view = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [vip],
      sales: [tierSale("t-vip", 7, 2, "14000000")],
    });
    expect(view?.rows[0]).toMatchObject({ unitsSold: 7, paymentCount: 2, remaining: 13, percentSold: 35 });
    expect(view?.totalUnits).toBe(7);
  });

  it("invents no stock for an option without a limit", () => {
    const view = buildOptionSales({
      category: "contribution",
      amountModel: "tiers",
      options: [open],
      sales: [tierSale("t-open", 4, 4, "400000")],
    });
    expect(view?.rows[0]).toMatchObject({ limit: null, remaining: null, percentSold: null, soldOut: false });
    expect(view?.anyLimited).toBe(false);
  });

  it("marks a sold-out option, and a limit lowered below sales leaves none rather than a negative", () => {
    const exact = buildOptionSales({ category: "event", amountModel: "tiers", options: [vip], sales: [tierSale("t-vip", 20, 9, "40000000")] });
    expect(exact?.rows[0]).toMatchObject({ remaining: 0, percentSold: 100, soldOut: true });

    const lowered = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [{ ...vip, limit: 15 }],
      sales: [tierSale("t-vip", 20, 9, "40000000")],
    });
    expect(lowered?.rows[0]).toMatchObject({ remaining: 0, soldOut: true, percentSold: 133 });
  });

  it("rounds the percentage down so 100% only ever means sold out", () => {
    const view = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [{ ...standard, limit: 1000 }],
      sales: [tierSale("t-standard", 999, 400, "99900000")],
    });
    expect(view?.rows[0]).toMatchObject({ percentSold: 99, soldOut: false, remaining: 1 });
  });

  it("matches by id, never by name: a renamed tier keeps its sales and a same-named one does not share them", () => {
    const view = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [
        { ...standard, name: "Regular (renamed)" },
        { ...premium, name: "Regular (renamed)" },
      ],
      sales: [tierSale("t-standard", 5, 5, "500000")],
    });
    expect(view?.rows.map((row) => row.unitsSold)).toEqual([5, 0]);
  });

  it("shows a hidden option only when it has sold something", () => {
    const view = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [standard, { ...premium, hidden: true }, { ...vip, hidden: true }],
      sales: [tierSale("t-vip", 2, 1, "4000000")],
    });
    expect(view?.rows.map((row) => [row.name, row.hidden])).toEqual([
      ["Standard Package", false],
      ["VIP Package", true],
    ]);
  });

  it("keeps a sale whose option this page could not read", () => {
    const view = buildOptionSales({
      category: "event",
      amountModel: "tiers",
      options: [standard],
      sales: [tierSale("t-gone", 1, 1, "100000")],
    });
    expect(view?.rows.at(-1)).toMatchObject({ id: "t-gone", name: "Option no longer listed", unitsSold: 1, amountKobo: "100000" });
  });

  it("words an event as tickets and an item collection as items", () => {
    const event = buildOptionSales({ category: "event", amountModel: "tiers", options: [standard], sales: [] });
    expect(event?.title).toBe("Ticket sales");
    expect(event?.unit).toEqual({ one: "ticket", many: "tickets" });

    const items = buildOptionSales({
      category: "items",
      amountModel: "items",
      options: [{ id: "i-jersey", name: "Jersey", hidden: false, sortOrder: 0, limit: 30 }],
      sales: [{ tierId: null, itemId: "i-jersey", unitsSold: 6, paymentCount: 4, amountKobo: "1800000" }],
    });
    expect(items?.title).toBe("Sales by item");
    expect(items?.rows[0]).toMatchObject({ unitsSold: 6, remaining: 24, percentSold: 20 });
  });

  it("reads item sales by item id and tier sales by tier id, never the other", () => {
    const view = buildOptionSales({
      category: "items",
      amountModel: "items",
      options: [{ id: "shared-id", name: "Cap", hidden: false, sortOrder: 0, limit: null }],
      sales: [tierSale("shared-id", 9, 9, "900000")],
    });
    expect(view?.rows[0]?.unitsSold).toBe(0);
  });

  it("shows nothing for fixed, open, or per-member collections, or with nothing to list", () => {
    for (const amountModel of ["fixed", "open_amount", "per_member"] as const) {
      expect(buildOptionSales({ category: "fundraiser", amountModel, options: [standard], sales: [] })).toBeNull();
    }
    expect(buildOptionSales({ category: "event", amountModel: "tiers", options: [], sales: [] })).toBeNull();
    expect(
      buildOptionSales({ category: "event", amountModel: "tiers", options: [{ ...standard, hidden: true }], sales: [] }),
    ).toBeNull();
  });

  it("passes amounts through as given, without arithmetic", () => {
    const view = buildOptionSales({
      category: "contribution",
      amountModel: "tiers",
      options: [standard],
      sales: [tierSale("t-standard", 1, 1, "9007199254740993")],
    });
    expect(view?.rows[0]?.amountKobo).toBe("9007199254740993");
  });
});

describe("unitsText", () => {
  it("chooses the singular for one", () => {
    expect(unitsText(1, { one: "ticket", many: "tickets" })).toBe("1 ticket");
    expect(unitsText(1200, { one: "ticket", many: "tickets" })).toBe("1,200 tickets");
  });
});
