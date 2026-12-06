"use client";

import type { Community, OfficerRole } from "@kolekto/db";
import {
  ActivityIcon,
  CollectionsIcon,
  cn,
  KolektoLogo,
  KolektoMark,
  MembersIcon,
  type NavIconProps,
  OverviewIcon,
  SettingsIcon,
} from "@kolekto/ui";
import { ChevronLeft, LogOut, Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentType, type ReactNode, useEffect, useState } from "react";
import { NotificationBell } from "./NotificationBell.tsx";
import { NotificationProvider } from "./NotificationProvider.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";
import { Avatar, CommunityAvatar } from "./Avatar.tsx";

interface NavItem {
  href: string;
  label: string;
  /** Kolekto's own nav icons (packages/ui NavIcons.tsx): outline at rest, tint + gold piece when active. */
  icon: ComponentType<NavIconProps>;
  /** The permission the page needs to show anything; null = every officer. UI only: each page and function re-checks. */
  requires: string | null;
}

function navItems(slug: string): NavItem[] {
  return [
    { href: `/c/${slug}`, label: "Overview", icon: OverviewIcon, requires: "community.view_dashboard" },
    { href: `/c/${slug}/collections`, label: "Collections", icon: CollectionsIcon, requires: "community.view_dashboard" },
    { href: `/c/${slug}/members`, label: "Members", icon: MembersIcon, requires: "member.view_contact" },
    { href: `/c/${slug}/activity`, label: "Activity", icon: ActivityIcon, requires: "audit.view" },
    { href: `/c/${slug}/settings`, label: "Settings", icon: SettingsIcon, requires: null },
  ];
}

/*
 * The community workspace shell.
 *
 *   sm and up  an evergreen sidebar (light mode; the dark surface in dark
 *              mode): logo and bell, the community card, the menu, and the
 *              profile / sign-out row at the bottom
 *   phones     a light sticky header (mark, name, bell, account menu) and a
 *              floating white tab bar at the bottom, in thumb reach
 *
 * The sidebar keeps <aside> → <nav> (tests/e2e/helpers/nav.ts scopes to it).
 */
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
  const [menuOpen, setMenuOpen] = useState(false);
  const granted = new Set(permissions);
  const items = navItems(community.slug).filter((item) => item.requires === null || granted.has(item.requires));
  const name = community.is_personal ? "My Workspace" : community.name;
  const isActive = (item: NavItem) =>
    item.href === `/c/${community.slug}` ? pathname === item.href : pathname.startsWith(item.href);
  // The new-collection wizard (/collections/new and /collections/{slug}/continue)
  // is a focused task with its own fixed Back / Continue bar at the bottom of a
  // phone. The tab bar sat on top of that bar and took its taps, so on phones
  // it steps aside there; the header menu still leads anywhere.
  const inWizard = /\/collections\/(new|[^/]+\/continue)\/?$/.test(pathname);

  // Close the account sheet on Escape (links close it themselves).
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  return (
    <NotificationProvider>
      <div className="flex min-h-screen">
        {/* Desktop sidebar. `sticky` + `isolate` make it a stacking context, so
            the notification panel (fixed, z-50) is layered with the sidebar as a
            whole. z-40 keeps that whole above the page column, whose animated
            `k-rise` headers are stacking contexts too and would otherwise cover
            the part of the panel that extends past the sidebar. */}
        <aside className="k-sidebar sticky top-0 isolate z-40 hidden h-screen w-[264px] shrink-0 flex-col overflow-hidden border-r sm:flex">
          <div aria-hidden="true" className="k-sidebar-pattern pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-64" />
          <div className="flex items-center justify-between px-5 pb-2 pt-5">
            <Link
              href="/communities"
              className="rounded-[var(--radius-sm)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
              title="Kolekto home"
            >
              <KolektoLogo size={26} />
            </Link>
            <NotificationBell />
          </div>
          <CommunityCard community={community} name={name} role={role} />
          <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-3 pt-4">
            <p className="px-3 pb-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--sidebar-muted)]">Menu</p>
            {items.map((item) => {
              const active = isActive(item);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-11 items-center gap-3 rounded-[12px] px-3 text-[14px] transition-colors duration-[var(--duration-fast)]",
                    "focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]",
                    active
                      ? "bg-[var(--sidebar-active-bg)] font-bold text-[var(--sidebar-active-fg)] shadow-[var(--shadow-sm)]"
                      : "font-semibold text-[var(--sidebar-muted)] hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-fg)]",
                  )}
                >
                  {active && <span aria-hidden="true" className="absolute inset-y-2.5 -left-3 w-1 rounded-r-full bg-[var(--sidebar-marker)]" />}
                  <Icon
                    active={active}
                    className={cn("h-5 w-5", active ? "text-[var(--sidebar-active-icon)]" : "text-[var(--sidebar-muted)]")}
                  />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-[var(--color-border)] px-3 py-2">
            <ThemeToggle className="h-10 rounded-[12px] px-3 text-sm font-semibold" />
          </div>
          <UserFooter userName={userName} avatarUrl={userAvatarUrl ?? null} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Phone header */}
          <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-bg)_88%,transparent)] px-4 py-2.5 backdrop-blur-md sm:hidden">
            <Link href={`/c/${community.slug}`} className="flex min-w-0 items-center gap-2.5 rounded-[var(--radius-pill)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]">
              <KolektoMark size={28} title="Kolekto" />
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-extrabold tracking-[-0.02em] text-[var(--color-text)]">{name}</span>
                <span className="block text-[11px] font-medium capitalize leading-3 text-[var(--color-text-muted)]">{role}</span>
              </span>
            </Link>
            <div className="flex shrink-0 items-center gap-1">
              <NotificationBell />
              <button
                type="button"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </button>
            </div>
          </header>

          {menuOpen && (
            <AccountSheet
              community={community}
              name={name}
              role={role}
              userName={userName}
              avatarUrl={userAvatarUrl ?? null}
              onClose={() => setMenuOpen(false)}
            />
          )}

          <main className={cn("flex-1 px-4 py-6 sm:px-8 sm:py-10", !inWizard && "k-has-bottom-bar")}>{children}</main>
        </div>

        {/* Phone tab bar (not inside the wizard, see inWizard) */}
        {!inWizard && (
        <nav
          aria-label="Workspace sections"
          className="k-safe-bottom fixed inset-x-0 bottom-0 z-30 px-3 sm:hidden"
        >
          <ul className="mx-auto flex max-w-md items-stretch justify-between gap-0.5 rounded-[24px] border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5 shadow-[var(--shadow-md)]">
            {items.map((item) => {
              const active = isActive(item);
              const Icon = item.icon;
              return (
                <li key={item.href} className="min-w-0 flex-1">
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-14 flex-col items-center justify-center gap-1 rounded-[20px] text-[10px] font-bold tracking-[-0.01em] transition-colors duration-[var(--duration-fast)]",
                      "focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]",
                      active
                        ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)] shadow-[var(--shadow-sm)]"
                        : "text-[var(--color-text-muted)] active:bg-[var(--color-surface-hover)]",
                    )}
                  >
                    <Icon active={active} className="h-[22px] w-[22px]" />
                    <span className="max-w-full truncate">{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        )}
      </div>
    </NotificationProvider>
  );
}

/** The community you are in, and as whom: a translucent card under the logo. */
function CommunityCard({ community, name, role }: { community: Community; name: string; role: OfficerRole }) {
  return (
    <div className="mx-3 mt-2 rounded-[16px] border border-[var(--sidebar-line)] bg-[var(--sidebar-chip)] p-3">
      <div className="flex items-center gap-3">
        <CommunityAvatar name={name} url={community.is_personal ? null : community.logo_url} className="h-10 w-10 text-sm" />
        <div className="min-w-0">
          <p className="truncate text-[14px] font-extrabold leading-5 tracking-[-0.015em] text-[var(--sidebar-fg)]" title={name}>
            {name}
          </p>
          <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-medium capitalize text-[var(--sidebar-muted)]">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--sidebar-marker)]" />
            {role}
          </p>
        </div>
      </div>
      {community.is_personal && <p className="mt-2 text-xs leading-4 text-[var(--sidebar-muted)]">Collections you run on your own.</p>}
      <Link
        href="/communities"
        className="mt-3 flex h-8 items-center justify-center rounded-[10px] border border-[var(--sidebar-line)] text-xs font-semibold text-[var(--sidebar-fg)] transition-colors hover:bg-[var(--sidebar-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
      >
        ← All communities
      </Link>
    </div>
  );
}

/** Phone account sheet, opened from the header menu button. */
function AccountSheet({
  name,
  role,
  userName,
  avatarUrl,
  onClose,
}: {
  community: Community;
  name: string;
  role: OfficerRole;
  userName: string;
  avatarUrl: string | null;
  onClose: () => void;
}) {
  const row =
    "flex h-12 items-center gap-3 rounded-[var(--radius-lg)] px-3 text-[15px] font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]";
  return (
    <div className="fixed inset-0 z-40 sm:hidden">
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-[rgb(11_26_21/0.45)]" />
      <div className="k-rise k-safe-bottom absolute inset-x-0 bottom-0 rounded-t-[var(--radius-xl)] border-t border-[var(--color-border)] bg-[var(--color-surface-raised)] px-3 pt-3 shadow-[var(--shadow-lg)]">
        <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-10 rounded-full bg-[var(--color-border-strong)] opacity-50" />
        <div className="flex items-center gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] p-3">
          <Avatar name={userName} url={avatarUrl} className="h-11 w-11 text-sm" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold text-[var(--color-text)]">{userName}</p>
            <p className="truncate text-xs text-[var(--color-text-muted)]">
              <span className="capitalize">{role}</span> · {name}
            </p>
          </div>
        </div>
        <div className="mt-2 flex flex-col py-1">
          <Link href="/account" className={row} onClick={onClose}>
            <UserRound className="h-5 w-5 text-[var(--color-text-muted)]" aria-hidden="true" />
            Your profile
          </Link>
          <Link href="/communities" className={row} onClick={onClose}>
            <ChevronLeft className="h-5 w-5 text-[var(--color-text-muted)]" aria-hidden="true" />
            All communities
          </Link>
          <ThemeToggle className="h-12 rounded-[var(--radius-lg)] px-3 text-[15px] font-semibold" />
        </div>
        <form action="/logout" method="post" className="border-t border-[var(--color-border)] py-2">
          <button type="submit" className={`${row} w-full text-[var(--color-danger-text)]`}>
            <LogOut className="h-5 w-5" aria-hidden="true" />
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

function UserFooter({ userName, avatarUrl }: { userName: string; avatarUrl: string | null }) {
  return (
    <form action="/logout" method="post" className="flex items-center justify-between gap-1 border-t border-[var(--color-border)] p-3">
      <Link
        href="/account"
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-[12px] p-1.5 hover:bg-[var(--color-surface-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        title="Your profile"
      >
        <Avatar name={userName} url={avatarUrl} className="h-8 w-8 text-[11px]" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-[var(--color-text)]">{userName}</span>
          <span className="block text-xs text-[var(--color-text-muted)]">Your profile</span>
        </span>
      </Link>
      <button
        type="submit"
        title="Sign out"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-danger-bg)] hover:text-[var(--color-danger-text)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">Sign out</span>
      </button>
    </form>
  );
}
