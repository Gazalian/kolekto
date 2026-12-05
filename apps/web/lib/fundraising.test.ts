import { describe, expect, it } from "vitest";
import {
  clampQuantity,
  donationPresets,
  donorInitials,
  progressBarWidth,
  progressPercent,
  quantityCeiling,
  relativeDay,
  remainingToTarget,
} from "./fundraising.ts";

describe("progressPercent", () => {
  it("is the floored whole percent of the target", () => {
    expect(progressPercent(12_500_000n, 50_000_000n)).toBe(25);
    expect(progressPercent(1n, 300n)).toBe(0);
    expect(progressPercent(299n, 300n)).toBe(99);
  });
  it("can exceed 100 when the target is passed", () => {
    expect(progressPercent(75_000_000n, 50_000_000n)).toBe(150);
  });
  it("is null without a usable target and 0 with nothing raised", () => {
    expect(progressPercent(100n, null)).toBeNull();
    expect(progressPercent(100n, 0n)).toBeNull();
    expect(progressPercent(0n, 500n)).toBe(0);
  });
  it("stays exact for very large amounts", () => {
    expect(progressPercent(9_007_199_254_740_993n, 18_014_398_509_481_986n)).toBe(50);
  });
});

describe("progressBarWidth", () => {
  it("caps at 100 and shows a sliver for a first small gift", () => {
    expect(progressBarWidth(150, 10n)).toBe(100);
    expect(progressBarWidth(0, 10n)).toBe(2);
    expect(progressBarWidth(0, 0n)).toBe(0);
    expect(progressBarWidth(40, 10n)).toBe(40);
    expect(progressBarWidth(null, 10n)).toBe(0);
  });
});

describe("remainingToTarget", () => {
  it("is what is left, or null once reached", () => {
    expect(remainingToTarget(12_500_000n, 50_000_000n)).toBe(37_500_000n);
    expect(remainingToTarget(50_000_000n, 50_000_000n)).toBeNull();
    expect(remainingToTarget(10n, null)).toBeNull();
  });
});

describe("donationPresets", () => {
  it("prefers the host's own suggestions, kept within range", () => {
    expect(
      donationPresets({ hostSuggestionsKobo: [100_000n, 300_000n], minKobo: 200_000n, maxKobo: null, useDefaults: true }),
    ).toEqual([300_000n]);
  });
  it("falls back to ₦5k–₦100k within min/max", () => {
    expect(donationPresets({ hostSuggestionsKobo: [], minKobo: null, maxKobo: null, useDefaults: true })).toEqual([
      500_000n,
      1_000_000n,
      2_000_000n,
      5_000_000n,
      10_000_000n,
    ]);
    expect(
      donationPresets({ hostSuggestionsKobo: [], minKobo: 1_000_000n, maxKobo: 5_000_000n, useDefaults: true }),
    ).toEqual([1_000_000n, 2_000_000n, 5_000_000n]);
  });
  it("offers the minimum when no default fits, and nothing when defaults are off", () => {
    expect(
      donationPresets({ hostSuggestionsKobo: [], minKobo: 20_000_000n, maxKobo: null, useDefaults: true }),
    ).toEqual([20_000_000n]);
    expect(donationPresets({ hostSuggestionsKobo: [], minKobo: null, maxKobo: null, useDefaults: false })).toEqual([]);
  });
});

describe("relativeDay", () => {
  const now = new Date("2026-12-01T10:00:00Z"); // 11:00 in Lagos
  it("reads by Lagos calendar day", () => {
    expect(relativeDay(new Date("2026-12-01T00:30:00Z"), now)).toBe("Today");
    // 23:30 UTC on 30 Nov is 00:30 on 1 Dec in Lagos.
    expect(relativeDay(new Date("2026-11-30T23:30:00Z"), now)).toBe("Today");
    expect(relativeDay(new Date("2026-11-30T12:00:00Z"), now)).toBe("Yesterday");
    expect(relativeDay(new Date("2026-11-27T12:00:00Z"), now)).toBe("4 days ago");
    expect(relativeDay(new Date("2026-11-01T12:00:00Z"), now)).toMatch(/Nov 2026/);
  });
});

describe("quantity bounds", () => {
  it("is the smallest of per-order limit, stock left and 1000", () => {
    expect(quantityCeiling(5, 3)).toBe(3);
    expect(quantityCeiling(5, null)).toBe(5);
    expect(quantityCeiling(null, null)).toBe(1000);
    expect(quantityCeiling(null, 0)).toBe(0);
    expect(quantityCeiling(null, -2)).toBe(0);
  });
  it("clamps into range", () => {
    expect(clampQuantity(0, 1, 5)).toBe(1);
    expect(clampQuantity(9, 1, 5)).toBe(5);
    expect(clampQuantity(2.7, 1, 5)).toBe(2);
    expect(clampQuantity(Number.NaN, 1, 5)).toBe(1);
  });
});

describe("donorInitials", () => {
  it("takes two initials, or none for anonymous", () => {
    expect(donorInitials("Ada O.")).toBe("AO");
    expect(donorInitials("cher")).toBe("C");
    expect(donorInitials(null)).toBeNull();
  });
});
