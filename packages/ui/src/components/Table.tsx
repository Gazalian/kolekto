import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";
import { cn } from "../cn.ts";

/**
 * A responsive table shell. Below `sm`, cells stack via `data-label` (CSS in
 * apps/web/app/globals.css) rather than forcing horizontal scroll on a phone
 * — a 5-column member table does not fit 360px, and horizontal scroll hides
 * columns a touch user does not know are there (section 22).
 */
export function Table({ className, ...props }: HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="k-table overflow-x-auto rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)]">
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}

export function Thead(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className="border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)] text-left font-mono text-[10.5px] uppercase tracking-[0.1em] text-[var(--color-text-muted)]" {...props} />;
}

export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th scope="col" className={cn("whitespace-nowrap px-4 py-3 font-semibold first:pl-5 last:pr-5", className)} {...props} />;
}

export function Tbody(props: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className="divide-y divide-[var(--color-border)]" {...props} />;
}

export function Tr({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn("transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-surface-hover)]", className)} {...props} />;
}

export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("px-4 py-3.5 align-middle text-[var(--color-text)] first:pl-5 last:pr-5", className)} {...props} />;
}
