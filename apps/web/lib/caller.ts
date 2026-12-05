import "server-only";

import { type CallerContext } from "@kolekto/db";
import { redirect } from "next/navigation";
import { isTransientAuthFailure } from "./auth-check.ts";
import { createClient } from "./supabase/server.ts";

/** The `CallerContext` every server action passes to `@kolekto/db`'s write functions, so the direct-Postgres connection impersonates the actual signed-in user rather than running with the connection's own privileges. */
export async function requireCallerContext(): Promise<CallerContext> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (!user) {
    // Session 87: an auth server that could not be reached is not a sign-out.
    // Thrown, so the page that called the action reports a failed save and
    // keeps what was typed, instead of being navigated to /login.
    if (isTransientAuthFailure(error)) throw new Error("Kolekto could not check your sign-in. Try again.");
    redirect("/login");
  }
  return { userId: user.id };
}
