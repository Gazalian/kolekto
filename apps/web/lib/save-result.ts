/**
 * What kind of failure a save was (session 87).
 *
 * The creation wizard used to receive `{ error: string }` and nothing else, so
 * it could not tell "fix this field" from "you are signed out" from "the
 * database refused" — and a failure that never reached our code at all (a
 * redirect answered with a sign-in page) surfaced as Next's own "An unexpected
 * response was received from the server". Each failure now carries a code the
 * client can act on. The message stays the sentence the organiser reads.
 *
 * Pure on purpose: no database client is imported. A `DatabaseError` from
 * `@kolekto/db` is recognised by shape (its `name` and the `CODE:` prefix it
 * parses from the raised exception).
 */

export type SaveFailureCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "UPLOAD"
  | "DATABASE"
  | "UNEXPECTED";

export interface SaveFailure {
  error: string;
  code: SaveFailureCode;
}

interface DatabaseErrorShape {
  name: "DatabaseError";
  message: string;
  code: string;
  sqlState?: string | undefined;
}

function isDatabaseError(error: unknown): error is DatabaseErrorShape {
  return (
    error instanceof Error &&
    error.name === "DatabaseError" &&
    typeof (error as { code?: unknown }).code === "string"
  );
}

/**
 * Turns a thrown write failure into a `SaveFailure`. `fallback` is used
 * whenever the underlying text is not one written for people: an uncoded
 * driver error (a dropped connection, a constraint nobody named) is reported
 * as a database failure in our words, never in the driver's.
 */
export function classifySaveFailure(error: unknown, fallback: string): SaveFailure {
  if (!isDatabaseError(error)) return { error: fallback, code: "UNEXPECTED" };
  const { code, sqlState, message } = error;
  if (code === "UNAUTHENTICATED" || sqlState === "28000") {
    return { error: "Your session has ended. Sign in again to continue.", code: "UNAUTHENTICATED" };
  }
  if (code === "FORBIDDEN" || sqlState === "42501") {
    return { error: "You do not have permission to change this collection.", code: "FORBIDDEN" };
  }
  if (code === "NOT_FOUND" || sqlState === "P0002") {
    return { error: "This draft could not be found. It may have been discarded.", code: "NOT_FOUND" };
  }
  if (code === "UNKNOWN") return { error: fallback, code: "DATABASE" };
  // A rule the database states in a sentence (P0001): the organiser can act on it.
  return { error: message, code: "VALIDATION" };
}

/**
 * The sentence the sign-in check answers a server action with when there is no
 * session (lib/supabase/middleware.ts). Shared so the wizard can recognise it
 * and offer to sign in again instead of showing it as a generic failure.
 */
export const SESSION_ENDED_MESSAGE = "Your session has ended. Sign in again to continue.";

export function isSessionEndedMessage(message: string | undefined | null): boolean {
  return typeof message === "string" && message.includes(SESSION_ENDED_MESSAGE);
}
