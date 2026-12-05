/**
 * "Signed out" versus "could not check" (session 87).
 *
 * `supabase.auth.getUser()` answers `user: null` both when there is no
 * session and when the auth server could not be reached (or answered 5xx).
 * Every guard treated both as signed out, so a momentary network or auth-
 * server hiccup sent a signed-in organiser — mid-wizard — to the sign-in
 * page, and a server action in flight got that page's HTML back ("An
 * unexpected response was received from the server").
 *
 * A transient failure is NOT a sign-out: the caller should retry or show an
 * error, never redirect to /login. An invalid, expired or missing session
 * (4xx) still is a sign-out.
 */
export function isTransientAuthFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, status } = error as { name?: unknown; status?: unknown };
  if (name === "AuthRetryableFetchError") return true;
  if (name === "AuthSessionMissingError") return false;
  return typeof status === "number" && (status === 0 || status >= 500);
}

/** The header Next.js sets on a server-action POST. */
export const SERVER_ACTION_HEADER = "next-action";
