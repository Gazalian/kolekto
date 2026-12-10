import { describe, expect, it } from "vitest";
import { historyActor, historyLabel } from "./collection-history.ts";

describe("historyLabel", () => {
  it("names known actions in plain language", () => {
    expect(historyLabel("collection.set_tiers")).toBe("Options changed");
    expect(historyLabel("collection.publish_silent")).toBe("Published without notifying members");
    expect(historyLabel("contribution.acknowledge")).toBe("Payments acknowledged");
  });

  it("reads an unknown action as words, never as a raw key", () => {
    expect(historyLabel("collection.some_new_thing")).toBe("Some new thing");
    expect(historyLabel("obligation.waive")).toBe("Obligation waive");
  });
});

describe("historyActor", () => {
  it("uses the recorded name, and Kolekto for an unnamed system entry", () => {
    expect(historyActor({ actor_type: "officer", actor_name_snapshot: "Ada Obi" })).toBe("Ada Obi");
    expect(historyActor({ actor_type: "system", actor_name_snapshot: "" })).toBe("Kolekto");
    expect(historyActor({ actor_type: "officer", actor_name_snapshot: " " })).toBe("Someone");
  });
});
