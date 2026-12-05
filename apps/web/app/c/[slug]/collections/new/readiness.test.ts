import { describe, expect, it } from "vitest";
import { flowFor } from "./flows.ts";
import {
  eventEndProblem,
  problemSectionIn,
  rangeProblem,
  resumeStep,
  sectionReady,
  stepForProblemSection,
  stepReady,
  windowProblem,
  type WizardSnapshot,
} from "./readiness.ts";

const blank: WizardSnapshot = {
  name: "",
  eventStartsAt: "",
  eventEndsAt: "",
  fixedAmount: "",
  minAmount: "",
  maxAmount: "",
  targetAmount: "",
  suggestedAmounts: [],
  tiers: [{ name: "", price: "" }],
  items: [{ name: "", price: "" }],
  audienceMode: "all_members",
  audienceGroupIds: [],
  startsAt: "",
  deadlineAt: "",
  codes: { enabled: false, prefix: "" },
  canConfigureCodes: true,
  codesLocked: false,
};

const fixed = flowFor("fixed");

describe("what blocks Continue", () => {
  it("needs a name of at least three characters", () => {
    expect(sectionReady("basics", { ...blank, name: "Ab" }, fixed)).toBe(false);
    expect(sectionReady("basics", { ...blank, name: "Levy" }, fixed)).toBe(true);
  });

  it("needs a valid, positive amount — not merely a non-empty one", () => {
    expect(sectionReady("amount", { ...blank, fixedAmount: "" }, fixed)).toBe(false);
    expect(sectionReady("amount", { ...blank, fixedAmount: "0" }, fixed)).toBe(false);
    expect(sectionReady("amount", { ...blank, fixedAmount: "20000" }, fixed)).toBe(true);
    expect(sectionReady("amount", { ...blank, fixedAmount: "20000.5" }, fixed)).toBe(true);
  });

  it("refuses a smallest amount above the largest", () => {
    const open = flowFor("open");
    expect(rangeProblem("5000", "1000")).toBeDefined();
    expect(rangeProblem("1000", "5000")).toBeUndefined();
    expect(sectionReady("openAmount", { ...blank, minAmount: "5000", maxAmount: "1000" }, open)).toBe(false);
    expect(sectionReady("openAmount", { ...blank, minAmount: "1000", maxAmount: "5000" }, open)).toBe(true);
    expect(sectionReady("openAmount", blank, open)).toBe(true);
  });

  it("refuses two packages with the same name, and a package with no price", () => {
    const tiered = flowFor("tiered");
    const tiers = [
      { name: "Gold", price: "50000" },
      { name: "gold", price: "20000" },
    ];
    expect(sectionReady("packages", { ...blank, tiers }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ name: "Gold", price: "" }] }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ name: "Gold", price: "50000" }] }, tiered)).toBe(true);
  });

  it("needs a group when the audience is groups", () => {
    expect(sectionReady("audience", { ...blank, audienceMode: "groups" }, fixed)).toBe(false);
    expect(sectionReady("audience", { ...blank, audienceMode: "groups", audienceGroupIds: ["g1"] }, fixed)).toBe(true);
  });

  it("refuses a window that closes before it opens, and an event that ends before it starts", () => {
    expect(windowProblem("2026-12-02T10:00", "2026-12-01T10:00")).toBeDefined();
    expect(windowProblem("2026-12-01T10:00", "")).toBeUndefined();
    expect(eventEndProblem("2026-12-02T10:00", "2026-12-01T10:00")).toBeDefined();
    const ticketing = flowFor("ticketing");
    expect(
      sectionReady("event", { ...blank, name: "Dinner", eventStartsAt: "2026-12-02T10:00", eventEndsAt: "2026-12-01T10:00" }, ticketing),
    ).toBe(false);
  });

  it("only asks for a reference prefix when references are switched on by someone who may", () => {
    expect(sectionReady("reference", { ...blank, codes: { enabled: true, prefix: "A" } }, fixed)).toBe(false);
    expect(sectionReady("reference", { ...blank, codes: { enabled: true, prefix: "AB" } }, fixed)).toBe(true);
    expect(sectionReady("reference", { ...blank, canConfigureCodes: false, codes: { enabled: true, prefix: "" } }, fixed)).toBe(true);
  });

  it("judges a merged step by every section on it", () => {
    const price = fixed.steps[1]!;
    expect(stepReady(price, { ...blank, fixedAmount: "5000" }, fixed)).toBe(true);
    expect(stepReady(price, blank, fixed)).toBe(false);
  });
});

describe("where a resumed draft opens", () => {
  const complete: WizardSnapshot = { ...blank, name: "Levy 2026", fixedAmount: "5000" };

  it("opens where it was left when nothing earlier is missing", () => {
    expect(resumeStep(fixed, 3, complete)).toBe(3);
  });

  it("clamps a position saved by the longer, pre-redesign flow", () => {
    expect(resumeStep(fixed, 9, complete)).toBe(fixed.steps.length);
  });

  it("never opens past a step with something required missing", () => {
    expect(resumeStep(fixed, 4, { ...complete, fixedAmount: "" })).toBe(2);
  });

  it("never opens on the type picker", () => {
    expect(resumeStep(fixed, 0, complete)).toBe(1);
  });
});

describe("whole numbers, lengths and schedules", () => {
  const tiered = flowFor("tiered");
  const items = flowFor("items");
  const recurring = flowFor("recurring");
  const fundraiser = flowFor("fundraiser");

  it("refuses letters, decimals and out-of-range limits on a package", () => {
    const tier = { name: "Gold", price: "50000" };
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, quantityLimit: "12a" }] }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, quantityLimit: "1.5" }] }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, quantityLimit: "0" }] }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, perOrderLimit: "1001" }] }, tiered)).toBe(false);
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, quantityLimit: "40", perOrderLimit: "" }] }, tiered)).toBe(true);
  });

  it("lets an item have none in stock but not a negative or lettered count", () => {
    const item = { name: "Blue", price: "35000" };
    expect(sectionReady("items", { ...blank, items: [{ ...item, quantityAvailable: "0" }] }, items)).toBe(true);
    expect(sectionReady("items", { ...blank, items: [{ ...item, quantityAvailable: "-1" }] }, items)).toBe(false);
    expect(sectionReady("items", { ...blank, items: [{ ...item, maxPerOrder: "two" }] }, items)).toBe(false);
  });

  it("holds descriptions to the limits the server holds them to", () => {
    expect(sectionReady("basics", { ...blank, name: "Levy", description: "x".repeat(2000) }, fixed)).toBe(true);
    expect(sectionReady("basics", { ...blank, name: "Levy", description: "x".repeat(2001) }, fixed)).toBe(false);
    const tier = { name: "Gold", price: "50000" };
    expect(sectionReady("packages", { ...blank, tiers: [{ ...tier, description: "x".repeat(501) }] }, tiered)).toBe(false);
    const story = { what: "x".repeat(2001), why: "", impact: "" };
    expect(sectionReady("story", { ...blank, name: "Health post", story }, fundraiser)).toBe(false);
    expect(sectionReady("story", { ...blank, name: "Health post", story: { ...story, what: "Roof" } }, fundraiser)).toBe(true);
  });

  it("needs a real repeat interval instead of quietly saving 1", () => {
    const schedule = (intervalCount: string, dueAfterDays = "0") => ({ ...blank, recurrence: { intervalCount, dueAfterDays } });
    expect(sectionReady("schedule", schedule(""), recurring)).toBe(false);
    expect(sectionReady("schedule", schedule("0"), recurring)).toBe(false);
    expect(sectionReady("schedule", schedule("13"), recurring)).toBe(false);
    expect(sectionReady("schedule", schedule("3", "181"), recurring)).toBe(false);
    expect(sectionReady("schedule", schedule("3", "7"), recurring)).toBe(true);
  });
});

describe("where a publish problem sends the host", () => {
  it("maps each database section to the step that asks for it", () => {
    expect(stepForProblemSection(fixed, "basics")).toBe(1);
    expect(stepForProblemSection(fixed, "amount")).toBe(2);
    expect(stepForProblemSection(fixed, "audience")).toBe(3);
    expect(stepForProblemSection(flowFor("tiered"), "tiers")).toBe(2);
    expect(stepForProblemSection(flowFor("ticketing"), "event")).toBe(1);
  });

  it("goes nowhere for a section this flow does not ask, or one it does not know", () => {
    expect(stepForProblemSection(fixed, "tiers")).toBeNull();
    expect(stepForProblemSection(fixed, "something-new")).toBeNull();
    expect(problemSectionIn(flowFor("tiered").steps[1]!, "tiers")).toBe("packages");
    expect(problemSectionIn(fixed.steps[0]!, "amount")).toBeNull();
  });
});
