import { Money } from "@kolekto/ui";
import { naira } from "../../../lib/collection-display.ts";
import { donorInitials, progressBarWidth, progressPercent, relativeDay, remainingToTarget } from "../../../lib/fundraising.ts";

/**
 * The parts of a fundraiser's public page that are about money given:
 * progress toward the target, and recent donations.
 *
 * Every figure comes from `app.get_public_collection_progress` / `_activity`,
 * which count APPLIED contributions only — the same rule the target-reached
 * check at checkout uses — so a pending, failed or twice-verified payment
 * never moves these numbers. A figure the host has hidden arrives as null and
 * is not drawn.
 */

export interface FundraiserProgressData {
  /** Integer kobo as digits; null when the host hides the amount raised. */
  raisedKobo: string | null;
  /** Applied contributions; null when hidden. */
  contributionCount: number | null;
  /** Integer kobo as digits; null when there is no target or it is hidden. */
  targetKobo: string | null;
  showProgressBar: boolean;
}

export interface DonationActivityRow {
  /** "Ada O." — or null for an anonymous giver. */
  displayName: string | null;
  amountKobo: string;
  capturedAt: string;
}

export function FundraiserProgress({
  progress,
  closesLabel,
  ended,
  compact = false,
}: {
  progress: FundraiserProgressData;
  /** "Closes 24 December 2026", already worded by the caller. */
  closesLabel?: string | null;
  ended?: boolean;
  compact?: boolean;
}) {
  const raised = progress.raisedKobo === null ? null : BigInt(progress.raisedKobo);
  const target = progress.targetKobo === null ? null : BigInt(progress.targetKobo);
  const percent = raised === null ? null : progressPercent(raised, target);
  const width = raised === null ? 0 : progressBarWidth(percent, raised);
  const left = raised === null ? null : remainingToTarget(raised, target);
  const reached = percent !== null && percent >= 100;
  const count = progress.contributionCount;

  return (
    <section
      aria-label="Fundraising progress"
      className="flex flex-col gap-3 rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-sm)]"
    >
      {raised !== null ? (
        <div className="flex flex-wrap items-end gap-x-2 gap-y-1">
          <span className={`text-[var(--color-text)] ${compact ? "" : ""}`}>
            <Money value={naira(raised)} size={compact ? "lg" : "xl"} weight="extrabold" />
          </span>
          <span className="pb-1 text-sm text-[var(--color-text-muted)]">
            raised{target !== null ? <> of {naira(target)} goal</> : null}
          </span>
        </div>
      ) : target !== null ? (
        <div className="flex flex-wrap items-end gap-x-2">
          <span className="text-[var(--color-text)]">
            <Money value={naira(target)} size={compact ? "lg" : "xl"} weight="extrabold" />
          </span>
          <span className="pb-1 text-sm text-[var(--color-text-muted)]">goal</span>
        </div>
      ) : null}

      {progress.showProgressBar && raised !== null && target !== null && (
        <div
          role="progressbar"
          aria-label="Raised toward the goal"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.min(percent ?? 0, 100)}
          aria-valuetext={`${percent ?? 0}% of the goal`}
          className="h-3 w-full overflow-hidden rounded-full bg-[var(--color-surface-sunken)]"
        >
          <div
            className="h-full rounded-full bg-[var(--color-primary)] transition-[width] duration-700 ease-out"
            style={{ width: `${width}%` }}
          />
        </div>
      )}

      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {percent !== null && raised !== null && (
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">Progress</dt>
            <dd className="font-extrabold tabular-nums text-[var(--color-primary-strong)]">{percent}%</dd>
            <span className="text-[var(--color-text-muted)]">{reached ? "— goal reached" : "of goal"}</span>
          </div>
        )}
        {count !== null && (
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">Donations</dt>
            <dd className="font-bold tabular-nums text-[var(--color-text)]">{count.toLocaleString("en-NG")}</dd>
            <span className="text-[var(--color-text-muted)]">{count === 1 ? "donation" : "donations"}</span>
          </div>
        )}
        {left !== null && !compact && (
          <div className="flex items-baseline gap-1">
            <dt className="sr-only">Still needed</dt>
            <dd className="font-bold tabular-nums text-[var(--color-text)]">{naira(left)}</dd>
            <span className="text-[var(--color-text-muted)]">to go</span>
          </div>
        )}
      </dl>

      {closesLabel && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-[var(--color-text-muted)]">
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${ended ? "bg-[var(--color-text-faint)]" : "bg-[var(--color-warning)]"}`} />
          {closesLabel}
        </p>
      )}
    </section>
  );
}

export function DonationActivity({
  rows,
  totalCount,
  now,
}: {
  rows: DonationActivityRow[];
  /** All applied donations, when shown; the list itself holds only the latest. */
  totalCount: number | null;
  now: Date;
}) {
  return (
    <section aria-labelledby="donations-heading" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="donations-heading" className="text-[19px] font-extrabold tracking-[-0.02em] text-[var(--color-text)]">
          Recent donations
        </h2>
        {totalCount !== null && totalCount > 0 && (
          <span className="text-sm text-[var(--color-text-muted)]">{totalCount.toLocaleString("en-NG")} in total</span>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border-strong)] px-4 py-5 text-center text-sm text-[var(--color-text-muted)]">
          No donations yet. Be the first to give.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--color-border)] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)]">
          {rows.map((row, index) => {
            const initials = donorInitials(row.displayName);
            return (
              <li key={`${row.capturedAt}-${index}`} className="flex items-center gap-3 px-4 py-3">
                <span
                  aria-hidden="true"
                  className={
                    initials
                      ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-bg)] text-sm font-extrabold text-[var(--color-success-text)]"
                      : "flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-sunken)] text-[var(--color-text-muted)]"
                  }
                >
                  {initials ?? (
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 21a8 8 0 0 0-16 0" />
                      <circle cx="12" cy="8" r="4" />
                    </svg>
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] font-bold text-[var(--color-text)]">
                    {row.displayName ?? "Anonymous donor"}
                  </span>
                  <span className="text-xs text-[var(--color-text-muted)]">{relativeDay(new Date(row.capturedAt), now)}</span>
                </span>
                <span className="shrink-0 text-[15px] font-extrabold tabular-nums text-[var(--color-text)]">
                  {naira(row.amountKobo)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
