import type { ReactNode } from "react";
import { cn } from "../cn.ts";
import { ToneIcon } from "./States.tsx";

/*
 * Status badge anatomy (brand guide 5.3; Brand Book "Status"):
 *   22 px tall, pill, 8 px side padding, 12/500 text, a 14 px leading icon,
 *   tint background, tone text. The word is always shown; the icon never
 *   replaces it. Emerald (paid) and burnt orange (pending) share a luminance,
 *   so colour alone would make them identical to a colour-blind reader.
 *
 *   success  emerald      money came in, done and good
 *   warning  burnt orange pending: waiting on a person or on time
 *   info     blue         being checked (by Kolekto, the organiser, the bank)
 *   danger   red          failed, overdue, needs action now
 *   neutral  stone        not started, ended, archived, cancelled
 *
 * Gold is never a badge colour: gold is the "goal reached" moment only.
 */
export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--color-surface-sunken)] text-[var(--color-text-muted)] border-[var(--color-border)]",
  success: "bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-transparent",
  warning: "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-transparent",
  danger: "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-transparent",
  info: "bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-transparent",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[var(--color-text-faint)]",
  success: "bg-[var(--color-success)]",
  warning: "bg-[var(--color-warning)]",
  danger: "bg-[var(--color-danger)]",
  info: "bg-[var(--color-info)]",
};

export interface BadgeProps {
  tone?: BadgeTone;
  /**
   * Leading icon, about 14 px. Defaults to the tone's icon so a badge is never
   * colour alone; pass `null` only for a plain tag that carries no status.
   */
  icon?: ReactNode | null;
  /** "dot" is the compact form for dense tables: a 6 px dot and the word, no fill. */
  variant?: "pill" | "dot";
  className?: string | undefined;
  children: ReactNode;
}

export function Badge({ tone = "neutral", icon, variant = "pill", className, children }: BadgeProps) {
  const lead = icon === undefined ? <ToneIcon tone={tone} /> : icon;
  if (variant === "dot") {
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-text)]", className)}>
        <span aria-hidden="true" className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASSES[tone])} />
        {children}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-[var(--radius-pill)] border px-2 text-xs font-medium leading-none",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {lead && (
        <span aria-hidden="true" className="inline-flex shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5">
          {lead}
        </span>
      )}
      {children}
    </span>
  );
}
