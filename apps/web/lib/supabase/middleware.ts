import { loadConfig } from "@kolekto/config";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isTransientAuthFailure, SERVER_ACTION_HEADER } from "../auth-check.ts";
import { SESSION_ENDED_MESSAGE } from "../save-result.ts";

const AUTH_PATHS = ["/login", "/signup", "/verify", "/forgot-password", "/reset-password"];
const ONBOARDING_PATHS = ["/welcome", "/setup"];
const PUBLIC_PATHS = [...AUTH_PATHS, "/invite", "/accept-invite", "/auth/callback"];

/**
 * First path segments that belong to the application itself, and therefore
 * cannot be a community's public address. A community slug is at least three
 * characters (communities_slug_format), so "c" could never collide; the rest
 * could, and a community whose slug is one of these words would have its
 * public page shadowed by the app's own route. Slug allocation does not yet
 * exclude them — noted in the Phase 3 report as a follow-up, because fixing it
 * means changing how Phase 2 allocates community slugs.
 */
const APP_SEGMENTS = new Set([
  "c",
  "communities",
  "login",
  "logout",
  "signup",
  "verify",
  "forgot-password",
  "reset-password",
  "welcome",
  "setup",
  "account",
  "notifications",
  "invite",
  "accept-invite",
  "auth",
  "api",
]);

/**
 * `/{community-slug}/{collection-slug}` — the published collection page. It is
 * public because a contributor has no account and is never asked for one
 * (section 16 of the Phase 3 brief; SEC-12 in the schema).
 *
 * The page itself reads through `app.get_public_collection`, which returns
 * whitelisted columns for published collections only. This check decides
 * whether to bounce the request to a sign-in page, nothing more.
 */
export function isPublicCollectionPath(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length === 2 && !APP_SEGMENTS.has(segments[0]!);
}

/**
 * `/{community-slug}` — a community's public page (20261122140000). Public
 * for the same reason as a collection page: the people it is for have no
 * account. The page reads through `app.get_public_community`, which returns
 * only a published page's whitelisted fields and 404s otherwise, so this
 * check only decides whether to bounce the request to sign-in.
 */
export function isPublicCommunityPath(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  return segments.length === 1 && !APP_SEGMENTS.has(segments[0]!);
}

/** The pages under a collection that a contributor (no account) reaches while paying. */
const PUBLIC_PAYMENT_PAGES = new Set([
  // Where the provider sends the contributor back; verifies and captures.
  "callback",
  // The local stand-in for the provider's checkout. The page itself 404s outside KOLEKTO_ENV=local.
  "fake-checkout",
  // The receipt page (the KLK reference is the bearer secret; no account needed).
  "receipt",
]);

/**
 * `/{community-slug}/{collection-slug}/payment/{callback|fake-checkout}` —
 * public for the same reason as the collection page: the person paying has
 * no account. Each page does its own checks (reference format, environment).
 */
export function isPublicPaymentPath(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 4 || APP_SEGMENTS.has(segments[0]!) || segments[2] !== "payment") return false;
  if (segments.length === 4) return PUBLIC_PAYMENT_PAGES.has(segments[3]!);
  // /{community}/{collection}/payment/receipt/pdf — the PDF download.
  if (segments.length === 5 && segments[3] === "receipt" && segments[4] === "pdf") return true;
  return false;
}

export function isPublicPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    isPublicCommunityPath(pathname) ||
    isPublicCollectionPath(pathname) ||
    isPublicPaymentPath(pathname)
  );
}

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isOnboardingPath(pathname: string): boolean {
  return ONBOARDING_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Build a redirect response that carries any Supabase session cookies the
 * current middleware pass refreshed. `getUser()` rotates the refresh token
 * (supabase/config.toml, `enable_refresh_token_rotation = true`), writing the
 * new cookies through `setAll` onto `response`. A plain `NextResponse.redirect`
 * returns a fresh response without those Set-Cookie headers, so the browser
 * keeps the already-used refresh token and the next request logs out — the
 * failure mode @supabase/ssr's own middleware guidance calls out ("you may be
 * causing the browser and server to go out of sync and terminate the user's
 * session prematurely"). Every `ResponseCookie` in `from.cookies` is copied,
 * so options (path, httpOnly, maxAge, sameSite, etc.) are preserved exactly.
 */
export function redirectWithRefreshedCookies(from: NextResponse, destination: URL): NextResponse {
  const to = NextResponse.redirect(destination);
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
  return to;
}

/**
 * The answer to a server action with no session: 401, `text/plain` exactly
 * (Next only surfaces the body when the content type is precisely that), and
 * any cookies this pass changed — the same reason as
 * `redirectWithRefreshedCookies`.
 */
export function sessionEndedResponse(from: NextResponse): NextResponse {
  const to = new NextResponse(SESSION_ENDED_MESSAGE, { status: 401 });
  to.headers.set("content-type", "text/plain");
  for (const cookie of from.cookies.getAll()) {
    to.cookies.set(cookie);
  }
  return to;
}

/**
 * Refreshes the Supabase session cookie on every request (@supabase/ssr's
 * required middleware pattern — without this, a Server Component sees a
 * stale or expired session) and redirects unauthenticated requests away from
 * everything but the public paths above.
 *
 * UI-level protection only (section 14: "UI visibility is NOT security").
 * Every table this app reads is still behind RLS, and every write still goes
 * through a permission-checked database function — this middleware exists so
 * a signed-out visitor sees a sign-in page instead of a page that loads and
 * then shows nothing.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const config = loadConfig();

  const supabase = createServerClient(config.supabaseUrl, config.supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  if (!user && !isPublicPath(pathname)) {
    // Session 87: the auth server could not be reached (or failed). That is
    // not a sign-out, so it is not answered with the sign-in page: the
    // request goes on, and the page or action makes its own checks (every
    // one of them still re-checks the session, and RLS holds regardless).
    if (isTransientAuthFailure(authError)) return response;

    // A server action expects a Flight response. Redirecting its POST to the
    // sign-in page handed it HTML, which Next reports only as "An unexpected
    // response was received from the server" — the wizard's mystery failure.
    // A plain-text 401 is surfaced by Next as this exact sentence instead
    // (server-action-reducer: status >= 400 with text/plain), and the page
    // that sent it stays open with everything typed in it.
    if (request.method === "POST" && request.headers.has(SERVER_ACTION_HEADER)) {
      return sessionEndedResponse(response);
    }

    const redirectUrl = new URL("/login", request.url);
    // The query is kept too, so "Continue editing → ?section=…" and a
    // wizard's `?draft=` survive signing in again.
    redirectUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return redirectWithRefreshedCookies(response, redirectUrl);
  }

  if (user) {
    if (isAuthPath(pathname) && !pathname.startsWith("/reset-password")) {
      return redirectWithRefreshedCookies(response, new URL("/communities", request.url));
    }

    if (!isPublicPath(pathname) || isOnboardingPath(pathname)) {
      const { data: userRow, error: userRowError } = await supabase
        .from("users")
        .select("onboarding_completed_at")
        .eq("id", user.id)
        .maybeSingle();

      // Session 87: a read that FAILED says nothing about onboarding. It used
      // to count as "not onboarded", which bounced a signed-in organiser to
      // /welcome and from there to /communities — away from the wizard.
      if (userRowError) return response;

      const onboarded = !!userRow?.onboarding_completed_at;

      if (!onboarded && !isOnboardingPath(pathname)) {
        return redirectWithRefreshedCookies(response, new URL("/welcome", request.url));
      }

      if (onboarded && isOnboardingPath(pathname)) {
        return redirectWithRefreshedCookies(response, new URL("/communities", request.url));
      }
    }
  }

  return response;
}
