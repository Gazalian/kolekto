/**
 * succession-view.ts — what the ownership hand-over shows (20261212100000).
 * Pure, so the screen's rules are unit-tested. Authority is decided only by
 * the database (app.nominate_ownership_successor, app.respond_ownership_succession,
 * app.cancel_ownership_succession); this mirrors it for display.
 */

/**
 * How an owner's own "Resign" works:
 *   direct     — another owner remains, so resigning ends their term as before;
 *   succession — they are the last owner: they must choose a successor first;
 *   pending    — a hand-over is already waiting for the successor's answer,
 *                shown in its own banner, so there is no Resign button.
 */
export type ResignMode = "direct" | "succession" | "pending";

export function resignMode(input: { activeOwnerCount: number; hasPendingSuccession: boolean }): ResignMode {
  if (input.hasPendingSuccession) return "pending";
  return input.activeOwnerCount > 1 ? "direct" : "succession";
}

/** Friendly text for the database's refusal codes. */
export function successionErrorMessage(code: string): string {
  switch (code) {
    case "FORBIDDEN":
      return "Only a current owner of this community can hand it over.";
    case "NOT_FOUND":
      return "That hand-over no longer exists. Reload to see where things stand.";
    case "NOT_PENDING":
      return "That hand-over has already been answered or withdrawn. Reload to see where things stand.";
    case "COOWNER_PRESENT":
      return "Another owner remains, so you can resign without choosing a successor.";
    case "SUCCESSION_PENDING":
      return "A hand-over is already waiting for an answer. Withdraw it first to choose someone else.";
    case "SUCCESSOR_SELF":
      return "Choose someone other than yourself.";
    case "SUCCESSOR_NOT_ELIGIBLE":
      return "That person cannot take over: only a current official of this community can become its owner.";
    case "SUCCESSOR_NOT_VERIFIED":
      return "That person cannot take over yet: they need an active account with a confirmed email.";
    case "SUCCESSOR_IS_SECOND_APPROVER":
      return "The withdrawal second approver cannot become the main owner. Replace the second approver first.";
    case "SUCCESSION_EXPIRED":
      return "This hand-over request has expired. The owner can send a new one.";
    case "OUTGOING_NO_LONGER_OWNER":
      return "The person handing over is no longer an owner, so this hand-over cannot complete.";
    case "NOT_ALLOWED":
      return "A personal workspace cannot be handed over.";
    case "INVALID_INPUT":
      return "Choose a successor.";
    default:
      return "The hand-over could not be completed. Reload and try again.";
  }
}
