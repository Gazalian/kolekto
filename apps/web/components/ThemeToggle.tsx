"use client";

import { cn } from "@kolekto/ui";
import { Moon } from "lucide-react";
import { useSyncExternalStore } from "react";
import { currentTheme, setTheme, subscribeToTheme, type Theme } from "../lib/theme.ts";

/** The "Dark mode" switch. Off (light) until the person turns it on. */
export function ThemeToggle({
  className,
  role = "switch",
}: {
  className?: string;
  /** Inside a role="menu" the control has to be a menu item. */
  role?: "switch" | "menuitemcheckbox";
}) {
  const theme = useSyncExternalStore(subscribeToTheme, currentTheme, (): Theme => "light");
  const on = theme === "dark";
  return (
    <button
      type="button"
      role={role}
      aria-checked={on}
      onClick={() => setTheme(on ? "light" : "dark")}
      className={cn(
        "flex w-full items-center gap-3 text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]",
        className,
      )}
    >
      <Moon className="h-[18px] w-[18px] shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
      <span className="flex-1 text-left">Dark mode</span>
      <span
        aria-hidden="true"
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          on ? "bg-[var(--color-primary)]" : "bg-[var(--color-border-strong)]",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--color-surface)] shadow-[var(--shadow-sm)] transition-transform",
            on && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}
