import { describe, expect, it } from "vitest";
import { canRemoveOption, quantityFloor, quantityProblem, stockLine } from "./option-stock.ts";

describe("option stock in Settings", () => {
  const premium = { sold: 20, held: 0 };

  it("raising a quantity is fine: 50 → 80 with 20 sold leaves 60", () => {
    expect(quantityProblem("80", premium)).toBeNull();
    expect(stockLine("80", premium)).toBe("20 sold · 60 left of 80");
  });

  it("lowering above what was sold is fine: 30 with 20 sold leaves 10", () => {
    expect(quantityProblem("30", premium)).toBeNull();
    expect(stockLine("30", premium)).toBe("20 sold · 10 left of 30");
  });

  it("lowering below what was sold is refused, saying why", () => {
    expect(quantityProblem("15", premium)).toBe("At least 20: that many have already been sold.");
  });

  it("units in checkout raise the floor, and are named", () => {
    const busy = { sold: 20, held: 2 };
    expect(quantityFloor(busy)).toBe(22);
    expect(quantityProblem("21", busy)).toBe("At least 22: 20 sold and 2 in checkout right now.");
    expect(stockLine("30", busy)).toBe("20 sold · 2 in checkout · 8 left of 30");
  });

  it("an empty quantity means unlimited, which is always allowed", () => {
    expect(quantityProblem("", premium)).toBeNull();
    expect(stockLine("", premium)).toBe("20 sold · no limit");
  });

  it("a new row has no stock and no floor", () => {
    expect(quantityProblem("1", undefined)).toBeNull();
    expect(canRemoveOption(undefined)).toBe(true);
  });

  it("only a row with nothing sold or held can be removed", () => {
    expect(canRemoveOption({ sold: 0, held: 0 })).toBe(true);
    expect(canRemoveOption({ sold: 1, held: 0 })).toBe(false);
    expect(canRemoveOption({ sold: 0, held: 1 })).toBe(false);
  });
});
