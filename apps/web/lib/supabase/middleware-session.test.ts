import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_ENDED_MESSAGE } from "../save-result.ts";

/**
 * `updateSession`'s decisions (session 87), with Supabase replaced by a stub:
 * which requests are sent to sign in, which are told their session ended, and
 * which are let through because the CHECK failed rather than the session.
 */

const state: {
  user: { id: string } | null;
  authError: unknown;
  userRow: { onboarding_completed_at: string | null } | null;
  userRowError: unknown;
} = { user: null, authError: null, userRow: null, userRowError: null };

vi.mock("@kolekto/config", () => ({
  loadConfig: () => ({ supabaseUrl: "http://127.0.0.1:1", supabasePublishableKey: "test" }),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: state.user }, error: state.authError }) },
    from: () => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: state.userRow, error: state.userRowError }),
      };
      return chain;
    },
  }),
}));

const { updateSession, sessionEndedResponse } = await import("./middleware.ts");

function request(path: string, init?: { method?: string; action?: boolean }): NextRequest {
  const headers = new Headers();
  if (init?.action) headers.set("next-action", "abc123");
  return new NextRequest(new URL(path, "http://127.0.0.1:3000"), { method: init?.method ?? "GET", headers });
}

beforeEach(() => {
  state.user = null;
  state.authError = null;
  state.userRow = null;
  state.userRowError = null;
});

describe("a request with no session", () => {
  it("sends a page load to sign in, keeping the path AND the query", async () => {
    const response = await updateSession(request("/c/estate/collections/new?draft=roof-appeal"));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/c/estate/collections/new?draft=roof-appeal");
  });

  it("answers a server action with a plain-text 401, never an HTML redirect", async () => {
    const response = await updateSession(request("/c/estate/collections/new", { method: "POST", action: true }));
    expect(response.status).toBe(401);
    // Exactly text/plain: Next only surfaces the body as the error message then.
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(response.headers.get("location")).toBeNull();
    expect(await response.text()).toBe(SESSION_ENDED_MESSAGE);
  });

  it("does not redirect when the auth server could not be reached (that is not a sign-out)", async () => {
    state.authError = { name: "AuthRetryableFetchError", status: 0, message: "fetch failed" };
    const response = await updateSession(request("/c/estate/collections/new"));
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  });

  it("still redirects for an invalid or missing session (4xx)", async () => {
    state.authError = { name: "AuthSessionMissingError", status: 400, message: "Auth session missing!" };
    const response = await updateSession(request("/c/estate/collections/new"));
    expect(response.status).toBe(307);
  });

  it("leaves public pages alone", async () => {
    const response = await updateSession(request("/estate/roof-appeal"));
    expect(response.headers.get("location")).toBeNull();
  });
});

describe("a signed-in request", () => {
  beforeEach(() => {
    state.user = { id: "u1" };
  });

  it("is let through when onboarding is complete", async () => {
    state.userRow = { onboarding_completed_at: "2026-11-01T00:00:00Z" };
    const response = await updateSession(request("/c/estate/collections/new"));
    expect(response.headers.get("location")).toBeNull();
  });

  it("is NOT sent to /welcome when the profile read failed — only when it says not onboarded", async () => {
    state.userRowError = { message: "connection reset" };
    const failed = await updateSession(request("/c/estate/collections/new"));
    expect(failed.headers.get("location")).toBeNull();

    state.userRowError = null;
    state.userRow = { onboarding_completed_at: null };
    const notOnboarded = await updateSession(request("/c/estate/collections/new"));
    expect(new URL(notOnboarded.headers.get("location")!).pathname).toBe("/welcome");
  });
});

describe("sessionEndedResponse", () => {
  it("carries refreshed cookies over", async () => {
    const { NextResponse } = await import("next/server");
    const from = NextResponse.next();
    from.cookies.set("sb-access-token", "fresh", { httpOnly: true, path: "/" });
    const to = sessionEndedResponse(from);
    expect(to.cookies.get("sb-access-token")?.value).toBe("fresh");
  });
});
