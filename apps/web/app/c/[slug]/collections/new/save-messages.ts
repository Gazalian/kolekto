import { isSessionEndedMessage, SESSION_ENDED_MESSAGE, type SaveFailureCode } from "../../../../../lib/save-result.ts";

/**
 * What the wizard says when a save THREW instead of answering (session 87).
 *
 * A server action that returns `{ error }` has already said what went wrong.
 * One that throws never reached a clean answer: the connection dropped, the
 * session had ended, or the response was not one the page could read — which
 * Next reports as "An unexpected response was received from the server".
 *
 * Every sentence here claims only what is true at that moment: what was typed
 * is still in this open page (it is React state, not yet stored), and the
 * steps already completed were saved when Continue was pressed on them. It
 * never says "nothing is lost" — closing the page would lose this step.
 */
export const UNEXPECTED_RESPONSE = "An unexpected response was received from the server.";

const KEEP_PAGE_OPEN = "What you typed is still on this page — keep it open. Earlier steps are already saved.";

export function describeThrownSave(cause: unknown, online = true): [string, SaveFailureCode] {
  const message = cause instanceof Error ? cause.message : "";
  if (isSessionEndedMessage(message)) {
    return [`${SESSION_ENDED_MESSAGE} ${KEEP_PAGE_OPEN}`, "UNAUTHENTICATED"];
  }
  if (!online || (cause instanceof TypeError && /fetch|network/i.test(message))) {
    return [`Kolekto could not be reached — check your connection and press the button again. ${KEEP_PAGE_OPEN}`, "UNEXPECTED"];
  }
  if (message.includes(UNEXPECTED_RESPONSE)) {
    return [`That did not save: the server's answer could not be read. Press the button again. ${KEEP_PAGE_OPEN}`, "UNEXPECTED"];
  }
  if (message) return [`That did not save: ${message.replace(/\.$/, "")}. ${KEEP_PAGE_OPEN}`, "UNEXPECTED"];
  return [`That did not save — press the button again. ${KEEP_PAGE_OPEN}`, "UNEXPECTED"];
}
