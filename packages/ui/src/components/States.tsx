import type { ReactNode } from "react";
import { cn } from "../cn.ts";

/**
 * The one spinner glyph in the product (fixes four separate implementations).
 * `data-spinner` keeps it turning under prefers-reduced-motion: a frozen
 * spinner reads as a hang.
 */
export function SpinnerGlyph({ className }: { className?: string }) {
  return (
    <svg
      data-spinner=""
      viewBox="0 0 24 24"
      className={cn("h-4 w-4 animate-spin", className)}
      aria-hidden="true"
      focusable="false"
      fill="none"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** A spinning indicator, always with a word beside it so a screen reader has something to announce. */
export function Spinner({ label = "Loading", className }: { label?: string; className?: string }) {
  return (
    <span role="status" className={cn("inline-flex items-center gap-2 text-sm text-[var(--color-text-muted)]", className)}>
      <SpinnerGlyph className="text-[var(--color-primary)]" />
      {label}
    </span>
  );
}

/** Skeleton block for a loading data surface: never a blank screen. Shapes should match the real layout. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("k-skeleton rounded-[var(--radius-sm)]", className)} />;
}

export interface EmptyStateProps {
  /** Small icon (legacy). Prefer `illustration`. */
  icon?: ReactNode;
  /** A brand illustration, e.g. <Illustration name="empty-collections" width={200} />. */
  illustration?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

/** The default state for any data surface with nothing in it yet: illustration, title, one sentence, one action. */
export function EmptyState({ icon, illustration, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] bg-[var(--color-surface)] px-6 py-10 text-center",
        className,
      )}
    >
      {illustration && <div className="mb-1">{illustration}</div>}
      {!illustration && icon && <div className="text-[var(--color-text-faint)]">{icon}</div>}
      <div className="max-w-sm space-y-1">
        <p className="text-base font-semibold text-[var(--color-text)]">{title}</p>
        {description && <p className="text-sm text-[var(--color-text-muted)]">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  description: string;
  action?: ReactNode;
}

/** An honest error state: financial software does not hide failures. */
export function ErrorState({ title = "Something went wrong", description, action }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 rounded-[var(--radius-lg)] bg-[var(--color-danger-bg)] px-6 py-10 text-center"
    >
      <span className="text-[var(--color-danger)]">
        <ToneIcon tone="danger" className="h-6 w-6" />
      </span>
      <p className="text-base font-semibold text-[var(--color-danger-text)]">{title}</p>
      <p className="max-w-sm text-sm text-[var(--color-text)]">{description}</p>
      {action}
    </div>
  );
}

export type BannerTone = "success" | "info" | "warning" | "danger" | "neutral";

const BANNER: Record<BannerTone, string> = {
  success: "bg-[var(--color-success-bg)] text-[var(--color-success-text)] border-[var(--color-success)]",
  info: "bg-[var(--color-info-bg)] text-[var(--color-info-text)] border-[var(--color-info)]",
  warning: "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)] border-[var(--color-warning)]",
  danger: "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)] border-[var(--color-danger)]",
  neutral: "bg-[var(--color-surface-sunken)] text-[var(--color-text)] border-[var(--color-border-strong)]",
};

/**
 * Inline, dismiss-free feedback (Kolekto has no toasts, so nothing disappears
 * before it is read). Say what happened, then what to do.
 */
export function Banner({
  tone,
  children,
  icon,
  className,
}: {
  tone: BannerTone;
  children: ReactNode;
  /** Override the tone's icon; pass `null` for none. */
  icon?: ReactNode | null;
  className?: string;
}) {
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-[var(--radius-md)] border-l-[3px] px-3.5 py-2.5 text-sm font-medium",
        BANNER[tone],
        className,
      )}
    >
      {icon !== null && <span className="mt-px shrink-0">{icon ?? <ToneIcon tone={tone} className="h-4 w-4" />}</span>}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Minimal icons for the tones, so @kolekto/ui needs no icon library. */
export function ToneIcon({ tone, className }: { tone: BannerTone; className?: string }) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: cn("h-4 w-4", className),
    "aria-hidden": true,
    focusable: false,
  };
  switch (tone) {
    case "success":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="m8.5 12.5 2.5 2.5 4.5-5" />
        </svg>
      );
    case "warning":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7.5V12l3 2" />
        </svg>
      );
    case "danger":
      return (
        <svg {...common}>
          <path d="M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z" />
          <path d="M12 9.5v4M12 17h.01" />
        </svg>
      );
    case "neutral":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M8 12h8" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
      );
  }
}
