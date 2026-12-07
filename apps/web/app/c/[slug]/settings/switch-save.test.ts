import { describe, expect, it } from "vitest";
import { SAVE_UNREACHABLE_MESSAGE, saveSwitch } from "./switch-save.ts";

describe("saveSwitch", () => {
  it("moves to the saved value and says so", async () => {
    expect(await saveSwitch(true, false, async () => ({ enabled: false }))).toEqual({
      value: false,
      message: { tone: "success", text: "Saved." },
    });
  });

  it("uses the value the server reports, not the one asked for", async () => {
    expect((await saveSwitch(true, false, async () => ({ enabled: true }))).value).toBe(true);
  });

  it("falls back to the requested value when the server confirms without one", async () => {
    expect((await saveSwitch(false, true, async () => ({}))).value).toBe(true);
  });

  it("goes back to the persisted value and shows the server's error when the save is refused", async () => {
    expect(await saveSwitch(true, false, async () => ({ error: "You do not have permission to change this." }))).toEqual({
      value: true,
      message: { tone: "danger", text: "You do not have permission to change this." },
    });
  });

  it("goes back to the persisted value when the save never reaches the server, instead of throwing", async () => {
    const outcome = await saveSwitch(false, true, async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(outcome).toEqual({ value: false, message: { tone: "danger", text: SAVE_UNREACHABLE_MESSAGE } });
  });
});
