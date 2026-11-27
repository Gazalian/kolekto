import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../cn.ts";

/*
 * Cards: one base, a few recipes (brand guide 5.2). White on cream, 16 px
 * radius (Brand Book), hairline border, the faintest shadow. Prefer a change
 * of tone over more shadow.
 *
 *   <Card>                       base: settings sections, panels
 *   <Card interactive>           whole card is the link; hover + focus ring
 *   <Card selected>              selectable option card (tiers, amounts, types)
 *   <Card tone="sunken">         stat tile ground, no border
 */
export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean | undefined;
  /** Selectable option card state. `undefined` means not selectable. */
  selected?: boolean | undefined;
  tone?: "surface" | "sunken" | undefined;
}

export function cardClasses({
  interactive = false,
  selected,
  tone = "surface",
  className,
}: {
  interactive?: boolean | undefined;
  selected?: boolean | undefined;
  tone?: "surface" | "sunken" | undefined;
  className?: string | undefined;
} = {}): string {
  return cn(
    "relative rounded-[var(--radius-card)]",
    tone === "surface"
      ? "border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)]"
      : "bg-[var(--color-surface-sunken)]",
    interactive &&
      "transition-colors duration-[var(--duration-fast)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] focus-within:[box-shadow:var(--focus-ring)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]",
    selected === true && "border-2 border-[var(--color-primary)] bg-[var(--color-success-bg)]",
    className,
  );
}

export function Card({ className, interactive, selected, tone, ...props }: CardProps) {
  return <div className={cardClasses({ interactive, selected, tone, className })} {...props} />;
}

export function CardHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("flex items-start justify-between gap-4 border-b border-[var(--color-border)] p-4 sm:px-5", className)} {...props} />
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("p-4 sm:p-5", className)} {...props} />;
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[15px] font-semibold leading-[22px] text-[var(--color-text)]", className)} {...props} />;
}

/** The check mark shown top-right on a selected option card. */
export function SelectedCheck({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--color-primary)] text-[var(--color-primary-fg)]",
        className,
      )}
    >
      <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="m3.5 8.5 3 3 6-6.5" />
      </svg>
    </span>
  );
}

/**
 * Record card (receipt, withdrawal detail): a tear-off slip with dashed top
 * and bottom edges, mono reference, two-column details.
 */
export function RecordCard({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius-md)] border-y-2 border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] px-5 py-5 shadow-[var(--shadow-sm)]",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/** A reference number set in JetBrains Mono, grouped (Brand Book: financial typography). */
export function Reference({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-sm tracking-wide text-[var(--color-text-muted)]", className)}>{children}</span>;
}
