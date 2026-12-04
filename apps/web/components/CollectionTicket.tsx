import { CollectionCover, coverCategory, type CoverCategory, Money, Perforation } from "@kolekto/ui";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { CATEGORY_LABEL } from "../lib/collection-display.ts";
import { FramedImage } from "./FramedImage.tsx";

/*
 * A collection as a ticket: every collection is a slip of the community's
 * record. Cover (the organiser's flyer, or the category's own drawing from
 * CollectionCover), the name and what it asks for, a tear-off perforation, and a stub
 * with the date. Used on the officer's collections list and on the public
 * community page, so a collection looks the same wherever it is met.
 */

/** Literal class strings (Tailwind must see them): the category's colour on the card. */
const TONE: Record<CoverCategory, { dot: string; edge: string }> = {
  dues: { dot: "bg-[var(--cat-dues-art)]", edge: "bg-[var(--cat-dues-bg)]" },
  contribution: { dot: "bg-[var(--cat-contribution-art)]", edge: "bg-[var(--cat-contribution-bg)]" },
  event: { dot: "bg-[var(--cat-event-art)]", edge: "bg-[var(--cat-event-bg)]" },
  fundraiser: { dot: "bg-[var(--cat-fundraiser-art)]", edge: "bg-[var(--cat-fundraiser-bg)]" },
  items: { dot: "bg-[var(--cat-items-art)]", edge: "bg-[var(--cat-items-bg)]" },
  other: { dot: "bg-[var(--cat-other-art)]", edge: "bg-[var(--cat-other-bg)]" },
};

export function CollectionTicket({
  href,
  name,
  category,
  coverUrl,
  status,
  amount,
  amountLabel,
  description,
  stub,
  index = 0,
  muted = false,
}: {
  href: string;
  name: string;
  category: string;
  coverUrl: string | null;
  /** A badge for the state (Draft, Paused, Ended…), shown on the cover. */
  status?: ReactNode;
  /** The configured ask, already formatted (never a collected figure: ADR 0006). */
  amount: string;
  /** What `amount` is, e.g. "Each person pays". */
  amountLabel?: string;
  description?: string | null;
  /** Stub content: a date, a count. */
  stub?: ReactNode;
  index?: number;
  /** Ended collections sit back a little. */
  muted?: boolean;
}) {
  const tone = TONE[coverCategory(category)];
  return (
    <Link
      href={href}
      style={{ "--k-i": index } as CSSProperties}
      className={`k-rise k-lift group relative isolate flex h-full flex-col rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)] hover:border-[var(--color-border-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none ${muted ? "opacity-80 saturate-50 hover:opacity-100 hover:saturate-100" : ""}`}
    >
      <div className="relative m-2 mb-0 h-36 overflow-hidden rounded-[22px]">
        {coverUrl ? (
          // A flyer from this deployment's collection-covers bucket, shown whole.
          <FramedImage src={coverUrl} className="h-full w-full" rounded="" />
        ) : (
          <CollectionCover
            category={category}
            className="transition-transform duration-[var(--duration-slow)] ease-[var(--ease-out)] group-hover:scale-[1.04]"
          />
        )}
        <div className="absolute left-2.5 top-2.5 flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--color-surface)] py-1 pl-2 pr-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--color-text)] shadow-[var(--shadow-sm)]">
            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${tone.dot}`} />
            {CATEGORY_LABEL[category] ?? "Collection"}
          </span>
          {status}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2 px-5 pb-3 pt-4">
        <h3 className="text-[17px] font-extrabold leading-6 tracking-[-0.02em] text-[var(--color-text)]">{name}</h3>
        {description && <p className="line-clamp-2 text-sm leading-5 text-[var(--color-text-muted)]">{description}</p>}
        <div className="relative mt-auto flex flex-col gap-0.5 self-start rounded-[14px] py-2 pl-3 pr-4">
          <span aria-hidden="true" className={`absolute inset-0 -z-10 rounded-[14px] opacity-70 ${tone.edge}`} />
          {amountLabel && <p className="text-xs font-medium text-[var(--color-text-muted)]">{amountLabel}</p>}
          {amount.startsWith("₦") && !amount.includes(" ") ? (
            <Money value={amount} size="lg" weight="extrabold" className="text-[var(--color-primary-strong)]" />
          ) : (
            <p className="text-[15px] font-bold text-[var(--color-primary-strong)]">{amount}</p>
          )}
        </div>
      </div>

      <Perforation ground="var(--color-bg)" />

      <div className="flex items-center justify-between gap-3 px-5 pb-4 pt-1 font-mono text-[11px] uppercase tracking-[0.08em] text-[var(--color-text-muted)]">
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">{stub}</span>
        <span
          aria-hidden="true"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-sunken)] text-[var(--color-text)] transition-colors duration-[var(--duration-fast)] group-hover:bg-[var(--color-primary)] group-hover:text-[var(--color-primary-fg)]"
        >
          <ArrowUpRight className="h-4 w-4" />
        </span>
      </div>
    </Link>
  );
}
