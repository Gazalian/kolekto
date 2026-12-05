"use client";

import { Minus, Plus } from "lucide-react";
import { clampQuantity } from "../lib/fundraising.ts";

/**
 * [-]  2  [+] — a quantity picked with buttons, not typed.
 *
 * The value can never leave [min, max]: minus is disabled at the minimum, plus
 * at the maximum, and every change is clamped. This is convenience, not
 * enforcement — the server resolves every quantity again, and the database
 * re-checks stock under a row lock before a payment starts.
 */
export function QuantityStepper({
  value,
  min = 1,
  max,
  onChange,
  label,
  size = "md",
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
  /** What is being counted, for screen readers: "Shirt". */
  label: string;
  size?: "md" | "lg";
}) {
  const current = clampQuantity(value, min, max);
  const atMin = current <= min;
  const atMax = current >= max;
  const box = size === "lg" ? "h-12 w-12" : "h-11 w-11";

  const button =
    "flex shrink-0 items-center justify-center rounded-full border transition-colors duration-[var(--duration-fast)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:border-[var(--color-border)] disabled:bg-[var(--color-surface-sunken)] disabled:text-[var(--color-text-faint)] border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:border-[var(--color-primary)] hover:bg-[var(--color-success-bg)] active:scale-95";

  return (
    <div role="group" aria-label={`Quantity of ${label}`} className="inline-flex items-center gap-1.5">
      <button
        type="button"
        className={`${button} ${box}`}
        disabled={atMin}
        aria-label={`One fewer ${label}`}
        onClick={() => onChange(clampQuantity(current - 1, min, max))}
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <output
        aria-live="polite"
        aria-label={`${current} ${label}`}
        className="min-w-[2.5rem] text-center text-[17px] font-extrabold tabular-nums text-[var(--color-text)]"
      >
        {current}
      </output>
      <button
        type="button"
        className={`${button} ${box}`}
        disabled={atMax}
        aria-label={`One more ${label}`}
        onClick={() => onChange(clampQuantity(current + 1, min, max))}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
