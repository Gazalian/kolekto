"use client";

import type { Community, OfficerRole } from "@kolekto/db";
import { cn, KolektoMark } from "@kolekto/ui";
import { Activity, Gift, LayoutGrid, LogOut, Menu, Settings, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import { NotificationBell } from "./NotificationBell.tsx";
import { NotificationProvider } from "./NotificationProvider.tsx";
import { Avatar, CommunityAvatar } from "./Avatar.tsx";

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutGrid;
  /** The permission the page needs to show anything; null = every officer. UI only: each page and function re-checks. */
  requires: string | null;
}

function navItems(slug: string): NavItem[] {
  return [
    { href: `/c/${slug}`, label: "Overview", icon: LayoutGrid, requires: "community.view_dashboard" },
    { href: `/c/${slug}/collections`, label: "Collections", icon: Gift, requires: "community.view_dashboard" },
    { href: `/c/${slug}/members`, label: "Members", icon: Users, requires: "member.view_contact" },
    { href: `/c/${slug}/activity`, label: "Activity", icon: Activity, requires: "audit.view" },
    { href: `/c/${slug}/settings`, label: "Settings", icon: Settings, requires: null },
  ];
}

export function AppShell({
  community,
  role,
  userName,
  userAvatarUrl,
  permissions,
  children,
}: {
  community: Community;
  role: OfficerRole;
  userName: string;
  userAvatarUrl?: string | null;
  /** The caller's permissions in this community (lib/permissions.ts), to hide pages that would show nothing. */
  permissions: readonly string[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const granted = new Set(permissions);
  const items = navItems(community.slug).filter((item) => item.requires === null || granted.has(item.requires));

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 p-3">
      {items.map((item) => {
        const active = item.href === `/c/${community.slug}` ? pathname === item.href : pathname.startsWith(item.href);
        const Icon = item.icon;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={() => setMobileOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              // Brand guide 5.6: active = emerald mist tint, evergreen text and a 3 px left bar.
              "relative flex items-center gap-2.5 rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold transition-colors",
              "focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]",
              active
                ? "bg-[var(--color-success-bg)] text-[var(--color-success-text)] before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-[var(--color-primary)]"
                : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <NotificationProvider>
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-[var(--color-border)] bg-[var(--color-surface)] sm:flex">
        <SidebarHeader community={community} role={role} />
        {nav}
        <div className="border-t border-[var(--color-border)] px-3 py-2">
          <NotificationBell />
        </div>
        <UserFooter userName={userName} avatarUrl={userAvatarUrl ?? null} />
      </aside>

      {/* Mobile top bar + slide-out */}
      <div className="flex flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 sm:hidden">
          <span className="flex min-w-0 items-center gap-2">
            <KolektoMark size={24} title="Kolekto" />
            <span className="truncate font-semibold text-[var(--color-text)]">{community.is_personal ? "My Workspace" : community.name}</span>
          </span>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <button
              type="button"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-[var(--radius-pill)] p-2 text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </header>
        {mobileOpen && (
          <div className="flex flex-col border-b border-[var(--color-border)] bg-[var(--color-surface)] sm:hidden">
            {nav}
            <UserFooter userName={userName} avatarUrl={userAvatarUrl ?? null} />
          </div>
        )}

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8">{children}</main>
      </div>
    </div>
    </NotificationProvider>
  );
}

function SidebarHeader({ community, role }: { community: Community; role: OfficerRole }) {
  return (
    <div className="border-b border-[var(--color-border)] p-4">
      <Link href="/communities" className="text-xs font-medium text-[var(--color-text-muted)] hover:underline">
        ← All communities
      </Link>
      <div className="mt-3 flex items-center gap-3">
        <CommunityAvatar name={community.is_personal ? "My Workspace" : community.name} />
        <div className="min-w-0">
          <p className="truncate font-semibold text-[var(--color-text)]" title={community.is_personal ? "My Workspace" : community.name}>
            {community.is_personal ? "My Workspace" : community.name}
          </p>
          <p className="text-xs capitalize text-[var(--color-text-muted)]">{role}</p>
        </div>
      </div>
    </div>
  );
}

function UserFooter({ userName, avatarUrl }: { userName: string; avatarUrl: string | null }) {
  return (
    <form action="/logout" method="post" className="flex items-center justify-between gap-2 border-t border-[var(--color-border)] p-3">
      <Link
        href="/account"
        className="flex min-w-0 items-center gap-2 rounded-[var(--radius-sm)] px-1 py-1 hover:bg-[var(--color-surface-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        title="Your profile"
      >
        <Avatar name={userName} url={avatarUrl} className="h-7 w-7 text-[10px]" />
        <span className="min-w-0">
          <span className="block truncate text-sm text-[var(--color-text)]">{userName}</span>
          <span className="block text-xs text-[var(--color-text-muted)]">Your profile</span>
        </span>
      </Link>
      <button
        type="submit"
        className="flex items-center gap-1.5 rounded-[var(--radius-sm)] px-2 py-1 text-xs font-medium text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
      >
        <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
        Sign out
      </button>
    </form>
  );
}
