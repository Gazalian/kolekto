"use client";

import { KolektoLogo } from "@kolekto/ui";
import Link from "next/link";
import { NotificationBell } from "./NotificationBell.tsx";
import { NotificationProvider } from "./NotificationProvider.tsx";
import { UserMenu } from "./UserMenu.tsx";

/**
 * Top bar for authenticated pages that live OUTSIDE a community workspace
 * (`/communities`, `/account`, `/notifications`). The community-scoped layout
 * (`app/c/[slug]/layout.tsx` → `AppShell`) already renders its own bell inside
 * its sidebar/mobile header; this bar fills the gap on every other
 * authenticated route so a signed-in user who has not navigated into a
 * specific community still has a notification entry point.
 *
 * The bar wraps its own `NotificationProvider`. Each page that uses the bar
 * owns its own polling loop — one per route — rather than sharing a global
 * provider, which keeps the shell consistent with how `AppShell` already
 * mounts its provider per community page.
 */
export function AuthenticatedTopBar({
  userName,
  email,
  avatarUrl,
}: {
  userName?: string;
  email?: string | null;
  avatarUrl?: string | null;
}) {
  return (
    <NotificationProvider>
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_86%,transparent)] px-4 py-3 backdrop-blur-md sm:px-6">
        <Link
          href="/communities"
          className="rounded-[var(--radius-sm)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        >
          {/* The real logo (D4), not the word typed out. */}
          <KolektoLogo size={28} />
        </Link>
        <div className="flex items-center gap-2">
          <NotificationBell />
          {userName && <UserMenu userName={userName} email={email ?? null} avatarUrl={avatarUrl ?? null} />}
        </div>
      </header>
    </NotificationProvider>
  );
}
