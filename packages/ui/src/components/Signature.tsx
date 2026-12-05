import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../cn.ts";

/*
 * Kolekto signature components: the pieces that make the product look like
 * Kolekto and not like a generic dashboard. Each one comes straight from the
 * Brand Book's graphic language:
 *
 *   Money        financial typography: naira sign at 70%, kobo at 60%, tabular
 *   CountDots    "The Count": one dot per contributor, filled = paid, gold = latest
 *   BarMark      "The Bar": pills on the 45° axis, one of them gold
 *   Eyebrow      mono overline with a short bar, like the Brand Book's section numbers
 *   PageHeader   one header recipe for every screen
 *   VaultCard    the one figure that matters, on an evergreen ink panel
 *   Medallion    an icon in a tinted circle (status, activity, notifications)
 *   Timeline     the record: every action has a name and a time
 *   Perforation  the tear-off line of a ticket or receipt
 *
 * No money arithmetic happens here. Money only re-sets a string that
 * @kolekto/domain already formatted; its text content is unchanged.
 */

// ── Money ───────────────────────────────────────────────────────────────────

export type MoneySize = "sm" | "md" | "lg" | "xl" | "hero";

const MONEY_SIZE: Record<MoneySize, string> = {
  sm: "text-[15px] leading-5",
  md: "text-lg leading-6",
  lg: "text-2xl leading-8 tracking-[-0.02em]",
  xl: "text-[32px] leading-10 tracking-[-0.03em]",
  hero: "text-[40px] leading-[44px] tracking-[-0.035em] sm:text-[48px] sm:leading-[52px]",
};

const MONEY_RE = /^(-?)(₦?)([\d,]+)(\.\d+)?$/;

/**
 * A formatted naira amount, set the way the Brand Book sets money: the naira
 * sign at 70% of the figure, kobo at 60%, both top-aligned, tabular figures.
 * Anything that is not a plain amount ("—", "≥ ₦5,000") is shown as given.
 * The spans add no whitespace, so the element's text is exactly `value`.
 */
export function Money({
  value,
  size = "md",
  className,
  weight = "bold",
}: {
  value: string;
  size?: MoneySize;
  className?: string;
  weight?: "semibold" | "bold" | "extrabold";
}) {
  const m = MONEY_RE.exec(value.trim());
  const w = weight === "extrabold" ? "font-extrabold" : weight === "bold" ? "font-bold" : "font-semibold";
  if (!m) return <span className={cn("tabular-nums", w, MONEY_SIZE[size], className)}>{value}</span>;
  const [, sign, symbol, whole, fraction] = m;
  return (
    <span data-money="" className={cn("inline-flex items-start whitespace-nowrap tabular-nums", w, MONEY_SIZE[size], className)}>
      {sign}
      {symbol && <span className="mr-[0.04em] mt-[0.12em] text-[0.7em] leading-none opacity-80">{symbol}</span>}
      {whole}
      {fraction && <span className="mt-[0.12em] text-[0.6em] leading-none opacity-70">{fraction}</span>}
    </span>
  );
}

// ── The Count ───────────────────────────────────────────────────────────────

/**
 * "The Count" (Brand Book graphic language): one dot per contributor. Filled
 * emerald = paid, outlined = still expected, gold = the most recent. Past
 * `max` people each dot stands for a share, so the picture stays honest about
 * proportion. Always paired with the numbers in words nearby.
 */
export function CountDots({
  filled,
  total,
  max = 30,
  label,
  latest = true,
  className,
  size = "md",
}: {
  filled: number;
  total: number;
  max?: number;
  /** Accessible summary, e.g. "142 of 180 members have paid". */
  label: string;
  /** Mark the newest filled dot in gold. */
  latest?: boolean;
  className?: string;
  size?: "sm" | "md";
}) {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeFilled = Math.max(0, Math.min(Math.floor(filled), safeTotal));
  const dots = Math.min(safeTotal, max);
  const lit = safeTotal === 0 ? 0 : safeTotal <= max ? safeFilled : Math.round((safeFilled / safeTotal) * dots);
  const d = size === "sm" ? "h-2 w-2" : "h-2.5 w-2.5";
  return (
    <span role="img" aria-label={label} className={cn("flex flex-wrap gap-1.5", className)}>
      {Array.from({ length: dots }, (_, i) => {
        const on = i < lit;
        const gold = latest && on && i === lit - 1;
        return (
          <span
            key={i}
            aria-hidden="true"
            className={cn(
              "k-dot rounded-full",
              d,
              gold
                ? "bg-[var(--color-accent)] shadow-[inset_0_0_0_1px_var(--color-accent-line)]"
                : on
                  ? "bg-[var(--color-primary)]"
                  : "border-[1.5px] border-[var(--color-border-strong)] opacity-70",
            )}
            style={{ animationDelay: `${Math.min(i, 40) * 18}ms` }}
          />
        );
      })}
    </span>
  );
}

// ── The Bar ─────────────────────────────────────────────────────────────────

/** "The Bar": three pills on the 45° axis, the last one gold. Decorative only. */
export function BarMark({ className, tone = "brand" }: { className?: string; tone?: "brand" | "ink" }) {
  const fg = tone === "ink" ? "var(--color-on-ink)" : "var(--color-primary)";
  return (
    <svg viewBox="0 0 48 24" className={cn("h-3 w-6", className)} aria-hidden="true" focusable="false">
      <g strokeWidth="5" strokeLinecap="round">
        <path d="M6 18 18 6" stroke={fg} />
        <path d="M18 18 30 6" stroke={fg} opacity="0.55" />
        <path d="M30 18 42 6" stroke="var(--color-accent)" />
      </g>
    </svg>
  );
}

// ── Eyebrow and headers ─────────────────────────────────────────────────────

/** Mono overline with a short emerald bar: "▬ COLLECTIONS". */
export function Eyebrow({ children, className, tone = "brand" }: { children: ReactNode; className?: string; tone?: "brand" | "ink" }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 font-mono text-[11px] font-medium uppercase tracking-[0.14em]",
        tone === "ink" ? "text-[var(--color-on-ink-muted)]" : "text-[var(--color-primary)]",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("h-[3px] w-4 rounded-full", tone === "ink" ? "bg-[var(--color-accent)]" : "bg-[var(--color-accent)]")} />
      {children}
    </span>
  );
}

/**
 * The header every screen uses: eyebrow, a heavy display title, one line of
 * description, meta (badges, dates), and actions that wrap under the title on
 * a phone.
 */
export function PageHeader({
  eyebrow,
  title,
  description,
  meta,
  actions,
  leading,
  className,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** An avatar or illustration before the title. */
  leading?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("k-rise flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between", className)}>
      <div className="flex min-w-0 items-start gap-4">
        {leading && <div className="shrink-0">{leading}</div>}
        <div className="min-w-0">
          {eyebrow && <Eyebrow className="mb-2">{eyebrow}</Eyebrow>}
          <h1 className="text-[28px] font-extrabold leading-[1.1] tracking-[-0.035em] text-[var(--color-text)] sm:text-[34px]">
            {title}
          </h1>
          {meta && <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm text-[var(--color-text-muted)]">{meta}</div>}
          {description && <p className="mt-2 max-w-2xl text-[15px] leading-6 text-[var(--color-text-muted)]">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** A section heading inside a page: title, optional count, a link or action on the right. */
export function SectionHeading({
  id,
  title,
  count,
  action,
  className,
  as: Tag = "h2",
}: {
  id?: string;
  title: ReactNode;
  count?: number;
  action?: ReactNode;
  className?: string;
  as?: "h2" | "h3";
}) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)}>
      <Tag id={id} className="flex items-center gap-2 text-[17px] font-bold tracking-[-0.015em] text-[var(--color-text)]">
        {title}
        {count !== undefined && (
          <span className="rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--color-text-muted)]">
            {count}
          </span>
        )}
      </Tag>
      {action}
    </div>
  );
}

// ── Vault card ──────────────────────────────────────────────────────────────

/**
 * The vault: the one figure that matters on a screen (available balance,
 * total collected, amount to pay), on an evergreen ink panel with the Gather
 * pattern in one corner and the gold contribution bar. Content passed as
 * children sits on the ink and should use the on-ink tokens.
 */
export function VaultCard({
  label,
  value,
  hint,
  action,
  children,
  className,
  footer,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** A strip under the panel body (lighter ink), for secondary figures. */
  footer?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "k-vault relative isolate overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-ink-line)] bg-[var(--color-ink)] text-[var(--color-on-ink)] shadow-[var(--shadow-sm)]",
        className,
      )}
    >
      <div aria-hidden="true" className="k-ink-pattern pointer-events-none absolute -right-10 -top-10 -z-10 h-56 w-56 rotate-6 rounded-[40px] opacity-60" />
      <div className="relative flex flex-1 flex-col gap-2 p-5 sm:p-6">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--color-on-ink-muted)]">
          <span aria-hidden="true" className="h-[5px] w-5 -rotate-45 rounded-full bg-[var(--color-accent)]" />
          {label}
        </div>
        <div className="text-[var(--color-on-ink)]">{value}</div>
        {hint && <div className="max-w-md text-sm leading-5 text-[var(--color-on-ink-muted)]">{hint}</div>}
        {children}
        {action && <div className="mt-3 flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      {footer && <div className="relative border-t border-[var(--color-ink-line)] bg-[var(--color-ink-raised)]/60">{footer}</div>}
    </div>
  );
}

// ── Medallion ───────────────────────────────────────────────────────────────

export type MedallionTone = "success" | "warning" | "danger" | "info" | "neutral" | "accent" | "brand";

const MEDALLION: Record<MedallionTone, string> = {
  success: "bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
  warning: "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]",
  danger: "bg-[var(--color-danger-bg)] text-[var(--color-danger-text)]",
  info: "bg-[var(--color-info-bg)] text-[var(--color-info-text)]",
  neutral: "bg-[var(--color-surface-sunken)] text-[var(--color-text-muted)]",
  accent: "bg-[var(--color-accent-bg)] text-[var(--color-accent-text)]",
  brand: "bg-[var(--color-primary)] text-[var(--color-primary-fg)]",
};

/** An icon in a tinted circle. The icon is decorative; the words next to it carry the meaning. */
export function Medallion({
  tone = "neutral",
  size = "md",
  children,
  className,
}: {
  tone?: MedallionTone;
  size?: "sm" | "md" | "lg" | "xl";
  children: ReactNode;
  className?: string;
}) {
  const s =
    size === "sm"
      ? "h-7 w-7 [&>svg]:h-3.5 [&>svg]:w-3.5"
      : size === "lg"
        ? "h-12 w-12 [&>svg]:h-5 [&>svg]:w-5"
        : size === "xl"
          ? "h-16 w-16 [&>svg]:h-7 [&>svg]:w-7"
          : "h-9 w-9 [&>svg]:h-4 [&>svg]:w-4";
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-full", s, MEDALLION[tone], className)}>
      {children}
    </span>
  );
}

// ── Timeline ────────────────────────────────────────────────────────────────

/** The record as a ledger line: each entry a node on one vertical rule. */
export function Timeline({ className, ...props }: HTMLAttributes<HTMLOListElement>) {
  return <ol className={cn("relative flex flex-col", className)} {...props} />;
}

export function TimelineItem({
  icon,
  tone = "neutral",
  time,
  children,
  aside,
  last = false,
  className,
}: {
  icon: ReactNode;
  tone?: MedallionTone;
  /** Already formatted time, wrapped in <time> by the caller if it has a datetime. */
  time?: ReactNode;
  children: ReactNode;
  /** Right-hand content: an amount, a badge. */
  aside?: ReactNode;
  last?: boolean;
  className?: string;
}) {
  return (
    <li className={cn("relative flex gap-3 pb-5 last:pb-0", className)}>
      {!last && <span aria-hidden="true" className="absolute bottom-0 left-[17px] top-10 w-px bg-[var(--color-border)]" />}
      <Medallion tone={tone}>{icon}</Medallion>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <div className="text-sm leading-5 text-[var(--color-text)]">{children}</div>
          {time && <div className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.06em] text-[var(--color-text-faint)]">{time}</div>}
        </div>
        {aside && <div className="shrink-0 sm:text-right">{aside}</div>}
      </div>
    </li>
  );
}

// ── Perforation ─────────────────────────────────────────────────────────────

/**
 * The tear-off line of a ticket or receipt: a dashed rule with a half-circle
 * notch cut from each edge. Place it as a direct child of a card that has
 * `overflow-visible`; the notches are drawn in the page colour.
 */
export function Perforation({ className, ground = "var(--color-bg)" }: { className?: string; ground?: string }) {
  return (
    <div aria-hidden="true" className={cn("relative h-5", className)}>
      <span className="absolute -left-2.5 top-0 h-5 w-5 rounded-full border border-[var(--color-border)] [clip-path:inset(0_0_0_50%)]" style={{ background: ground }} />
      <span className="absolute inset-x-4 top-1/2 border-t-2 border-dashed border-[var(--color-border)]" />
      <span className="absolute -right-2.5 top-0 h-5 w-5 rounded-full border border-[var(--color-border)] [clip-path:inset(0_50%_0_0)]" style={{ background: ground }} />
    </div>
  );
}
