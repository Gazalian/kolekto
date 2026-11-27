import type { ReactNode } from "react";
import { cn } from "../cn.ts";

/*
 * Stat tile: the single design for every figure tile (replaces the four
 * variants that existed before). Sunken ground, no border, overline label,
 * a tabular figure, one hint line, optional status icon before the label.
 */
export type StatTone = "default" | "primary" | "success" | "warning" | "danger" | "muted";

const VALUE_TONE: Record<StatTone, string> = {
  default: "text-[var(--color-text)]",
  primary: "text-[var(--color-primary)]",
  success: "text-[var(--color-success)]",
  warning: "text-[var(--color-warning)]",
  danger: "text-[var(--color-danger)]",
  muted: "text-[var(--color-text-muted)]",
};

export interface StatTileProps {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: StatTone;
  className?: string;
  /** Extra content under the hint (a button, a link). */
  children?: ReactNode;
}

export function StatTile({ label, value, hint, icon, tone = "default", className, children }: StatTileProps) {
  return (
    <div className={cn("flex flex-col gap-1 rounded-[var(--radius-md)] bg-[var(--color-surface-sunken)] p-4", className)}>
      <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.04em] text-[var(--color-text-muted)]">
        {icon && (
          <span aria-hidden="true" className="inline-flex [&>svg]:h-3.5 [&>svg]:w-3.5">
            {icon}
          </span>
        )}
        {label}
      </div>
      <div className={cn("text-[22px] font-semibold leading-7 tabular-nums tracking-[-0.01em]", VALUE_TONE[tone])}>{value}</div>
      {hint && <div className="text-[13px] leading-[18px] text-[var(--color-text-muted)]">{hint}</div>}
      {children}
    </div>
  );
}

/**
 * Hero money card: the one figure that matters on the screen (Available
 * balance, amount to pay) at money-hero size, with its action underneath.
 */
export function HeroMoney({
  label,
  value,
  hint,
  action,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-[var(--radius-card)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-sm)] sm:p-6",
        className,
      )}
    >
      <div className="text-sm font-medium text-[var(--color-text-muted)]">{label}</div>
      <div className="text-[32px] font-semibold leading-10 tabular-nums tracking-[-0.02em] text-[var(--color-primary)]">{value}</div>
      {hint && <div className="text-sm text-[var(--color-text-muted)]">{hint}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
