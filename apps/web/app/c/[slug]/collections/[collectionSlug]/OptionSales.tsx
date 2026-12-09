"use client";

import { Badge, Money } from "@kolekto/ui";
import { useState } from "react";
import { nairaText } from "./contributor-register.ts";
import { unitsText, type OptionSalesRow, type OptionSalesView } from "./option-sales.ts";

/** Beyond this many options the rest wait behind "Show all", so the Overview stays an overview. */
export const OPTION_SALES_VISIBLE = 6;

/**
 * Sales per ticket type, option or item, on the Overview. Units sold lead
 * each tile; a progress bar appears only where the option has a limit. The
 * amounts are the lines' own kobo, formatted, never added up here.
 */
export function OptionSales({ view }: { view: OptionSalesView }) {
  const [showAll, setShowAll] = useState(false);
  const overflow = view.rows.length - OPTION_SALES_VISIBLE;
  const rows = showAll || overflow <= 0 ? view.rows : view.rows.slice(0, OPTION_SALES_VISIBLE);

  return (
    <section
      aria-labelledby="option-sales-heading"
      className="k-rise flex flex-col gap-4 rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-sm)] sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="option-sales-heading" className="text-sm font-bold text-[var(--color-text)]">
          {view.title}
        </h2>
        <p className="font-mono text-xs uppercase tracking-[0.08em] text-[var(--color-text-muted)]">
          {unitsText(view.totalUnits, view.unit)} sold
        </p>
      </div>

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => (
          <OptionTile key={row.id} row={row} unit={view.unit} />
        ))}
      </ul>

      {overflow > 0 && (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
          className="self-start rounded-[var(--radius-pill)] text-sm font-semibold text-[var(--color-primary)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        >
          {showAll ? "Show fewer" : `Show all ${view.rows.length}`}
        </button>
      )}

      <p className="text-xs text-[var(--color-text-muted)]">
        Successful payments only, before fees. Payments still in progress or being checked are not counted.
      </p>
    </section>
  );
}

function OptionTile({ row, unit }: { row: OptionSalesRow; unit: OptionSalesView["unit"] }) {
  const sold = `${unitsText(row.unitsSold, unit)} sold${row.limit === null ? "" : ` out of ${row.limit.toLocaleString()}`}`;
  return (
    <li className="flex flex-col gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] p-4">
      <div className="flex min-h-[22px] items-start justify-between gap-2">
        <p className="min-w-0 break-words pt-px text-sm font-semibold text-[var(--color-text)]">
          {row.name}
          {row.hidden && <span className="font-normal text-[var(--color-text-muted)]"> (hidden)</span>}
        </p>
        {row.soldOut && <Badge tone="success">Sold out</Badge>}
      </div>

      <div className="flex flex-col gap-0.5">
        <p className="sr-only">{sold}</p>
        <p className="flex items-baseline gap-1.5" aria-hidden="true">
          <span className="text-[28px] font-extrabold leading-8 tracking-[-0.02em] tabular-nums text-[var(--color-text)]">
            {row.unitsSold.toLocaleString()}
          </span>
          {row.limit !== null && (
            <span className="text-sm font-semibold tabular-nums text-[var(--color-text-muted)]">/ {row.limit.toLocaleString()}</span>
          )}
        </p>
        <p className="text-xs text-[var(--color-text-muted)]" aria-hidden="true">
          {row.unitsSold === 1 ? unit.one : unit.many} sold
        </p>
      </div>

      {row.limit !== null && row.percentSold !== null && (
        <div className="flex flex-col gap-1.5">
          <div
            className="h-2 overflow-hidden rounded-[var(--radius-pill)] bg-[var(--color-border)]"
            role="progressbar"
            aria-label={`${row.name} sold`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(row.percentSold, 100)}
            aria-valuetext={`${row.percentSold}% sold`}
          >
            <div
              className="h-full rounded-[var(--radius-pill)] bg-[var(--color-primary)] transition-[width] duration-[var(--duration-base)] ease-[var(--ease-standard)]"
              style={{ width: `${Math.min(row.percentSold, 100)}%` }}
            />
          </div>
          <p className="flex justify-between gap-2 text-xs tabular-nums text-[var(--color-text-muted)]">
            <span className="font-semibold text-[var(--color-text)]">{row.percentSold}% sold</span>
            <span>{row.soldOut ? "None left" : `${(row.remaining ?? 0).toLocaleString()} left`}</span>
          </p>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-t border-[var(--color-border)] pt-2.5 text-xs text-[var(--color-text-muted)]">
        <span className="font-semibold text-[var(--color-text)]">
          <Money value={nairaText(row.amountKobo)} size="sm" weight="bold" /> generated
        </span>
        <span>
          {row.paymentCount.toLocaleString()} {row.paymentCount === 1 ? "payment" : "payments"}
        </span>
      </div>
    </li>
  );
}
