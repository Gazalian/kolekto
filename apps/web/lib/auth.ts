import "server-only";

import type { User } from "@kolekto/db";
import { redirect } from "next/navigation";
import { isTransientAuthFailure } from "./auth-check.ts";
import { createClient } from "./supabase/server.ts";

/**
 * The signed-in user's `public.users` row (ADR 0004: never `auth.users`
 * directly — that table is a login, not a profile). Returns `null` rather
 * than redirecting, for callers on a page that renders differently either
 * way (the landing page's "Sign in" vs "Go to your communities").
 */
export async function getCurrentUser(): Promise<User | null> {
  const supabase = await createClient();
  const {
    data: { user: authUser },
  } = await supabase.auth.getUser();
  if (!authUser) return null;

  const { data } = await supabase.from("users").select("*").eq("id", authUser.id).single();
  return (data as User | null) ?? null;
}

/**
 * For a page that only makes sense signed in. Middleware already redirects an
 * anonymous request away from most routes; this is the same guard at the page
 * level, for defence in depth and for pages middleware does not cover.
 *
 * Session 87: only a real absence of a session (or of the profile row) sends
 * someone to sign in. A check that FAILED — the auth server unreachable, the
 * profile read erroring — throws instead, so the page shows an error with
 * "Try again" (app/error.tsx). It used to redirect a signed-in organiser to
 * /login, which middleware then bounced to /communities: the "thrown out of
 * the wizard" report.
 */
export async function requireUser(): Promise<User> {
  const supabase = await createClient();
  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser();
  if (!authUser) {
    if (isTransientAuthFailure(authError)) throw new Error("Kolekto could not check your sign-in. Try again.");
    redirect("/login");
  }

  const { data, error } = await supabase.from("users").select("*").eq("id", authUser.id).maybeSingle();
  if (error) throw new Error("Your account could not be loaded. Try again.");
  if (!data) redirect("/login");
  return data as User;
}
