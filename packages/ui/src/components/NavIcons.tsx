import type { ReactNode } from "react";
import { cn } from "../cn.ts";

/**
 * Kolekto's own navigation icons, drawn for the workspace sidebar, the phone
 * tab bar and the top bar — not a stock icon set.
 *
 * One grammar for all of them, taken from the Brand Book: a 24-unit grid,
 * 1.8 stroke, round caps and joins, soft corners. At rest an icon is a plain
 * outline in the current text colour. Active (`active`), it gains a soft
 * tint of the same colour and ONE gold piece — the Brand Book's "contribution
 * bar" — so the page you are on reads at a glance without a second colour
 * doing the work: the shape and the label still carry the meaning.
 *
 * Each picture is the idea of its page, not a generic glyph:
 *   Overview     a panel with a rising count, the latest bar in gold
 *   Collections  a collection ticket with a perforated stub and a coin
 *   Members      a person among others: the circle of a community
 *   Activity     the record: a ledger rule with entries, one highlighted
 *   Settings     three sliders, one being set
 *   Bell         a bell whose clapper is the gold dot
 *
 * Decorative: always paired with a visible label or an aria-label.
 */
export interface NavIconProps {
  active?: boolean;
  className?: string;
}

const GOLD = "var(--color-accent)";

function Frame({ className, children }: { className?: string | undefined; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={cn("h-5 w-5 shrink-0", className)}
    >
      {children}
    </svg>
  );
}

/** The soft tint behind an active shape. */
const tint = (active: boolean | undefined) => (active ? { fill: "currentColor", fillOpacity: 0.16 } : {});

export function OverviewIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="5" {...tint(active)} />
      <path d="M8 16.5v-2.5M12 16.5v-5" />
      <path d="M16 16.5V8" stroke={active ? GOLD : "currentColor"} strokeWidth={active ? 2.4 : 1.8} />
    </Frame>
  );
}

export function CollectionsIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <path
        d="M3.5 8A2.5 2.5 0 016 5.5h12A2.5 2.5 0 0120.5 8v1.6a2.4 2.4 0 000 4.8V16a2.5 2.5 0 01-2.5 2.5H6A2.5 2.5 0 013.5 16v-1.6a2.4 2.4 0 000-4.8z"
        {...tint(active)}
      />
      <path d="M15.5 8.2v.6M15.5 11.7v.6M15.5 15.2v.6" />
      <circle cx="9.5" cy="12" r="2.4" fill={active ? GOLD : "none"} stroke={active ? GOLD : "currentColor"} />
    </Frame>
  );
}

export function MembersIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <circle cx="12" cy="8.2" r="3" fill={active ? GOLD : "none"} stroke={active ? GOLD : "currentColor"} />
      <path d="M6.8 19c.3-3 2.5-5.1 5.2-5.1s4.9 2.1 5.2 5.1z" {...tint(active)} />
      <circle cx="5" cy="9.8" r="1.9" />
      <path d="M2.5 16.6c.2-1.7 1.2-2.9 2.6-3.3" />
      <circle cx="19" cy="9.8" r="1.9" />
      <path d="M21.5 16.6c-.2-1.7-1.2-2.9-2.6-3.3" />
    </Frame>
  );
}

export function ActivityIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <path d="M6.5 4.5v15" strokeOpacity={0.45} />
      <circle cx="6.5" cy="6.5" r="1.7" fill="currentColor" stroke="none" />
      <circle cx="6.5" cy="12" r={active ? 2.3 : 1.7} fill={active ? GOLD : "currentColor"} stroke="none" />
      <circle cx="6.5" cy="17.5" r="1.7" fill="currentColor" stroke="none" />
      <path d="M11 6.5h8.5M11 17.5h6.5" />
      <rect x="10.5" y="9.6" width="10" height="4.8" rx="2.4" {...tint(active)} />
    </Frame>
  );
}

export function SettingsIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <path d="M3.5 6.5h9M17.5 6.5h3M3.5 12h3M11.5 12h9M3.5 17.5h7M15.5 17.5h5" />
      <circle cx="15" cy="6.5" r="2.4" {...tint(active)} />
      <circle cx="9" cy="12" r="2.4" fill={active ? GOLD : "none"} stroke={active ? GOLD : "currentColor"} />
      <circle cx="13" cy="17.5" r="2.4" {...tint(active)} />
    </Frame>
  );
}

export function BellIcon({ active, className }: NavIconProps) {
  return (
    <Frame className={className}>
      <path d="M12 3.6v1.2" />
      <path d="M6.2 16.6v-5.2a5.8 5.8 0 0111.6 0v5.2l1.4 1.6H4.8z" {...tint(active)} />
      <circle cx="12" cy="20.4" r="1.5" fill={GOLD} stroke="none" />
    </Frame>
  );
}
