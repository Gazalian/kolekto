import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OPTION_SALES_VISIBLE, OptionSales } from "./OptionSales.tsx";
import { buildOptionSales, type OptionConfig, type OptionSalesInput } from "./option-sales.ts";

function render(options: OptionConfig[], sales: OptionSalesInput[], category: "event" | "contribution" = "event"): string {
  const view = buildOptionSales({ category, amountModel: "tiers", options, sales });
  if (!view) throw new Error("expected a view");
  return renderToStaticMarkup(createElement(OptionSales, { view }));
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("OptionSales", () => {
  it("leads with units sold against the limit, then percent, remaining and revenue", () => {
    const html = render(
      [{ id: "p", name: "Premium Package", hidden: false, sortOrder: 0, limit: 50 }],
      [{ tierId: "p", itemId: null, unitsSold: 20, paymentCount: 12, amountKobo: "20000000" }],
      "contribution",
    );
    expect(text(html)).toContain("20 units sold out of 50");
    expect(text(html)).toContain("40% sold");
    expect(text(html)).toContain("30 left");
    expect(html).toContain("₦</span>200,000");
    expect(text(html)).toContain("generated");
    expect(text(html)).toContain("12 payments");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuetext="40% sold"');
  });

  it("draws no progress bar and no stock for an unlimited option", () => {
    const html = render(
      [{ id: "s", name: "Supporter", hidden: false, sortOrder: 0, limit: null }],
      [{ tierId: "s", itemId: null, unitsSold: 4, paymentCount: 3, amountKobo: "200000" }],
    );
    expect(html).not.toContain('role="progressbar"');
    expect(text(html)).not.toContain("left");
    expect(text(html)).toContain("4 tickets sold");
  });

  it("says Sold out at the limit", () => {
    const html = render(
      [{ id: "v", name: "VIP", hidden: false, sortOrder: 0, limit: 20 }],
      [{ tierId: "v", itemId: null, unitsSold: 20, paymentCount: 9, amountKobo: "40000000" }],
    );
    expect(text(html)).toContain("Sold out");
    expect(text(html)).toContain("None left");
  });

  it("shows the first few options and offers the rest behind Show all", () => {
    const options = Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, name: `Option ${i + 1}`, hidden: false, sortOrder: i, limit: null }));
    const html = render(options, []);
    expect(html.match(/<li /g)?.length).toBe(OPTION_SALES_VISIBLE);
    expect(text(html)).toContain("Show all 9");
    expect(text(html)).not.toContain("Option 7");
  });

  it("has no Show all when everything fits", () => {
    const options = Array.from({ length: OPTION_SALES_VISIBLE }, (_, i) => ({ id: `t${i}`, name: `Option ${i + 1}`, hidden: false, sortOrder: i, limit: null }));
    const html = render(options, []);
    expect(html.match(/<li /g)?.length).toBe(OPTION_SALES_VISIBLE);
    expect(html).not.toContain("<button");
  });
});
