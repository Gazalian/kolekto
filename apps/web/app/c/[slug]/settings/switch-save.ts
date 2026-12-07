/**
 * What a settings switch shows after a save attempt. A switch only moves to
 * the new value when the server said it saved; otherwise it goes back to the
 * value the database still has. That includes a save that never reached the
 * server (offline, dropped connection): the server action's promise rejects,
 * and without this the rejection would take the whole page to the error
 * screen instead.
 */
export type SwitchSaveOutcome = {
  value: boolean;
  message: { tone: "success" | "danger"; text: string };
};

export const SAVE_UNREACHABLE_MESSAGE = "The change could not be saved. Check your connection and try again.";

export async function saveSwitch(
  previous: boolean,
  next: boolean,
  save: () => Promise<{ error?: string; enabled?: boolean }>,
): Promise<SwitchSaveOutcome> {
  let result: { error?: string; enabled?: boolean };
  try {
    result = await save();
  } catch {
    return { value: previous, message: { tone: "danger", text: SAVE_UNREACHABLE_MESSAGE } };
  }
  if (result.error) return { value: previous, message: { tone: "danger", text: result.error } };
  return { value: result.enabled ?? next, message: { tone: "success", text: "Saved." } };
}
