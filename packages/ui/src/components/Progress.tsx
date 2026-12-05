import { cn } from "../cn.ts";

/*
 * Progress bar (brand guide 5.8). Track sunken, fill emerald, 8 px, round.
 * At 100% or more the fill turns harvest gold with a gold-dark outline (gold
 * alone is too faint on the light track) and says "Goal reached": the one
 * gold moment in the product. The percentage is always shown as text.
 *
 * Only render progress where a real collected figure exists (ADR 0006).
 */
export interface ProgressBarProps {
  /** 0 to 1, may exceed 1. */
  value: number;
  /** Accessible name, e.g. "Progress toward ₦500,000". */
  label: string;
  showPercent?: boolean;
  className?: string;
}

export function ProgressBar({ value, label, showPercent = true, className }: ProgressBarProps) {
  const ratio = Number.isFinite(value) ? Math.max(0, value) : 0;
  const pct = Math.round(ratio * 100);
  const reached = ratio >= 1;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-center gap-3">
        <div
          role="progressbar"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(pct, 100)}
          aria-valuetext={reached ? `Goal reached, ${pct}%` : `${pct}%`}
          className="h-2 flex-1 overflow-hidden rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)]"
        >
          <div
            className={cn(
              "h-full rounded-[var(--radius-pill)] transition-[width] duration-[var(--duration-base)] ease-[var(--ease-standard)]",
              reached
                ? "bg-[var(--color-accent)] shadow-[inset_0_0_0_1px_var(--color-accent-line)]"
                : "bg-[var(--color-primary)]",
            )}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
        {showPercent && (
          <span className="min-w-[3ch] text-right text-sm font-semibold tabular-nums text-[var(--color-text)]">{pct}%</span>
        )}
      </div>
      {reached && (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-accent-text)]">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
            <path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" />
          </svg>
          Goal reached
        </span>
      )}
    </div>
  );
}
