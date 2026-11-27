"use client";

import { type KeyboardEvent, type ReactNode, useId, useRef } from "react";
import { cn } from "../cn.ts";

/*
 * One Tabs component (replaces three hand-built versions). Underline style:
 * a 2 px emerald underline on the active tab; scrolls sideways on phones.
 * Keyboard: Left/Right/Home/End move between tabs (WAI-ARIA tabs pattern,
 * automatic activation).
 */
export interface TabItem<T extends string = string> {
  id: T;
  label: ReactNode;
  /** Optional count shown after the label. */
  count?: number;
  disabled?: boolean;
}

export interface TabsProps<T extends string = string> {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (id: T) => void;
  /** Accessible name for the tab list. */
  label: string;
  className?: string;
  /** Prefix for ids, so panels can point back with tabPanelProps(). */
  idPrefix?: string;
}

export function Tabs<T extends string = string>({ items, value, onChange, label, className, idPrefix }: TabsProps<T>) {
  const auto = useId();
  const prefix = idPrefix ?? auto;
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const pos = enabled.indexOf(index);
    let next: number | undefined;
    if (event.key === "ArrowRight") next = enabled[(pos + 1) % enabled.length];
    else if (event.key === "ArrowLeft") next = enabled[(pos - 1 + enabled.length) % enabled.length];
    else if (event.key === "Home") next = enabled[0];
    else if (event.key === "End") next = enabled[enabled.length - 1];
    if (next === undefined) return;
    event.preventDefault();
    const item = items[next];
    if (!item) return;
    onChange(item.id);
    refs.current[next]?.focus();
  }

  return (
    <div className={cn("-mx-1 overflow-x-auto px-1", className)}>
      <div role="tablist" aria-label={label} className="flex min-w-max gap-1 border-b border-[var(--color-border)]">
        {items.map((item, index) => {
          const selected = item.id === value;
          return (
            <button
              key={item.id}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={`${prefix}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${prefix}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              disabled={item.disabled}
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "relative -mb-px inline-flex h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition-colors duration-[var(--duration-fast)]",
                "focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] focus-visible:rounded-[var(--radius-sm)]",
                "disabled:cursor-not-allowed disabled:opacity-50",
                selected
                  ? "border-[var(--color-primary)] text-[var(--color-text)]"
                  : "border-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)]",
              )}
            >
              {item.label}
              {item.count !== undefined && (
                <span
                  className={cn(
                    "rounded-[var(--radius-pill)] px-1.5 text-xs tabular-nums",
                    selected ? "bg-[var(--color-success-bg)] text-[var(--color-success-text)]" : "bg-[var(--color-surface-sunken)]",
                  )}
                >
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Props for the panel that belongs to a tab, so it is labelled by that tab. */
export function tabPanelProps(idPrefix: string, id: string) {
  return {
    role: "tabpanel" as const,
    id: `${idPrefix}-panel-${id}`,
    "aria-labelledby": `${idPrefix}-tab-${id}`,
    tabIndex: 0,
  };
}
