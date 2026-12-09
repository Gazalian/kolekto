import { BalanceTile, Banner, CountDots, Money, VaultCard } from "@kolekto/ui";
import type { ReactNode } from "react";
import { formatDistanceToNow } from "../../../../../lib/format.ts";
import { nairaText, type OverviewView } from "./contributor-register.ts";
import type { ExpectedView } from "./money-view.ts";

/**
 * The collection's money at a glance: exactly four figures.
 *
 *   Total raised       every successful payment, before fees (contributions)
 *   Available balance  net money released by the automatic T+1 step (ledger)
 *   Pending balance    net money from successful payments not yet released (ledger)
 *   Total withdrawn    completed payouts (ledger)
 *
 * Each balance sits on its own coloured ground (BalanceTile: available mint,
 * pending honey, withdrawn lavender), always with its name.
 *
 * They are NOT four slices of one total: Total raised is gross, the balances
 * are net of fees, and money on hold or being withdrawn sits in neither
 * balance. Those two amounts are shown on their own line, only when non-zero,
 * so no money goes unaccounted for on screen. This component formats kobo
 * strings and does no arithmetic on money, so the screen cannot disagree with
 * the record.
 */
export function FinancialOverview({
  overview,
  target,
  expected,
  peopleLabel,
  withdrawAction,
  pendingNote,
}: {
  overview: OverviewView;
  /** The collection's target, in kobo, when it has one. */
  target: string | null;
  /** Who is expected to pay; null when this collection has no expected list. */
  expected: ExpectedView | null;
  /** "Members", "Attendees"… — what the people on this collection's list are called. */
  peopleLabel: string;
  /** The Withdraw button and its explanation, under Available. */
  withdrawAction?: ReactNode;
  /** When the next pending money becomes available, if known. */
  pendingNote?: string | null;
}) {
  // Progress in tenths of a percent, in integer arithmetic: the amounts never
  // become floating point, only the finished percentage becomes text.
  const tenths =
    target && BigInt(target) > 0n ? (BigInt(overview.totalRaisedKobo) * 1000n) / BigInt(target) : null;
  const progress =
    tenths === null
      ? null
      : { text: `${tenths / 10n}${tenths % 10n === 0n ? "" : `.${tenths % 10n}`}`, bar: `${(tenths > 1000n ? 1000n : tenths) / 10n}` };

  const balances = overview.canViewBalances;

  return (
    <section aria-labelledby="financial-overview-heading" className="flex flex-col gap-4">
      <h2 id="financial-overview-heading" className="sr-only">
        Money
      </h2>

      <div className={`grid gap-4 ${balances ? "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" : ""}`}>
        {/* The headline: everything contributors have paid, on the ink vault. */}
        <VaultCard
          className="k-rise flex flex-col"
          label="Total raised"
          value={<Money value={nairaText(overview.totalRaisedKobo)} size="hero" weight="extrabold" />}
          hint={
            overview.contributionCount === 0
              ? "No successful payments yet"
              : `${overview.contributionCount.toLocaleString()} successful ${overview.contributionCount === 1 ? "payment" : "payments"}, before fees${
                  // The people figures below replace the Fees stat on an expected list, so the fees are named here.
                  expected && overview.feesDeductedKobo !== "0" ? ` · ${nairaText(overview.feesDeductedKobo)} fees deducted` : ""
                }`
          }
          footer={
            progress !== null && target ? (
              <div className="flex flex-col gap-2 px-5 py-4 sm:px-6">
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-bold text-[var(--color-on-ink)]">{progress.text}% of the target</span>
                  <span className="tabular-nums text-[var(--color-on-ink-muted)]">{nairaText(target)}</span>
                </div>
                <div
                  className="h-2.5 overflow-hidden rounded-full bg-[var(--color-ink-line)]"
                  role="progressbar"
                  aria-label="Progress towards target"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuetext={`${progress.text}%`}
                >
                  <div
                    className="h-full rounded-full bg-[var(--color-accent)] transition-[width] duration-[var(--duration-slow)] ease-[var(--ease-out)]"
                    style={{ width: `${progress.bar}%` }}
                  />
                </div>
              </div>
            ) : undefined
          }
        />

        {balances ? (
          <div className="flex flex-col gap-4">
            <BalanceTile
              kind="available"
              size="xl"
              label="Available balance"
              value={nairaText(overview.availableKobo ?? "0")}
              note="Ready to withdraw now"
              rounded="xl"
              className="k-rise flex-1"
            >
              {withdrawAction && <div className="mt-4 flex flex-col gap-1.5">{withdrawAction}</div>}
            </BalanceTile>
            <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
              <BalanceTile
                kind="settling"
                label="Pending balance"
                value={nairaText(overview.pendingKobo ?? "0")}
                note={pendingNote ?? "Received. Available to withdraw once it settles, usually the next working day"}
                rounded="xl"
                className="k-rise"
              />
              <BalanceTile
                kind="withdrawn"
                label="Total withdrawn"
                value={nairaText(overview.withdrawnKobo ?? "0")}
                note="Paid out to your bank"
                rounded="xl"
                className="k-rise"
              />
            </div>
            {(hasAmount(overview.withdrawingKobo) || hasAmount(overview.onHoldKobo)) && (
              // Credited money that is in neither balance above. Values from the database, not derived here.
              <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] px-4 py-2.5 text-xs text-[var(--color-text-muted)]">
                <dl className="flex flex-wrap gap-x-5 gap-y-1">
                  {hasAmount(overview.withdrawingKobo) && (
                    <div className="flex gap-1.5">
                      <dt>Being withdrawn</dt>
                      <dd className="font-semibold tabular-nums text-[var(--color-text)]">{nairaText(overview.withdrawingKobo ?? "0")}</dd>
                    </div>
                  )}
                  {hasAmount(overview.onHoldKobo) && (
                    <div className="flex gap-1.5">
                      <dt>On hold</dt>
                      <dd className="font-semibold tabular-nums text-[var(--color-text)]">{nairaText(overview.onHoldKobo ?? "0")}</dd>
                    </div>
                  )}
                </dl>
                <p>Credited to the collection, but in neither balance above.</p>
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] px-4 py-3 text-xs text-[var(--color-text-muted)]">
            Balances and withdrawals are visible to officers with the balance permission.
          </p>
        )}
      </div>

      {/* People: who has paid. Basic statistics, not money figures. */}
      <div className="flex flex-col gap-4 rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-sm)] sm:p-6">
        {expected && expected.expectedCount > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="text-sm font-bold text-[var(--color-text)]">Who has paid</p>
              <p className="font-mono text-xs uppercase tracking-[0.08em] text-[var(--color-text-muted)]">
                {expected.paidCount.toLocaleString()} of {expected.expectedCount.toLocaleString()}
              </p>
            </div>
            <CountDots
              filled={expected.paidCount}
              total={expected.expectedCount}
              max={60}
              label={`${expected.paidCount.toLocaleString()} of ${expected.expectedCount.toLocaleString()} ${peopleLabel.toLowerCase()} have paid`}
            />
          </div>
        )}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {expected ? (
            <>
              <Stat label={`${peopleLabel} expected`} value={expected.expectedCount.toLocaleString()} hint={expected.exemptCount > 0 ? `${expected.exemptCount} exempt` : undefined} />
              <Stat label="Paid" value={expected.paidCount.toLocaleString()} tone="success" />
              <Stat
                label="Yet to pay"
                value={(expected.unpaidCount + expected.partlyPaidCount).toLocaleString()}
                tone={expected.unpaidCount + expected.partlyPaidCount > 0 ? "warning" : undefined}
                hint={expected.partlyPaidCount > 0 ? `${expected.partlyPaidCount} partly paid` : undefined}
              />
              <Stat
                label="Still expected"
                value={`${expected.outstandingComplete ? "" : "≥ "}${nairaText(expected.outstandingKobo)}`}
                hint="Not yet paid, not money received"
                money
              />
            </>
          ) : (
            <>
              <Stat label="Contributors" value={overview.contributorCount.toLocaleString()} hint="Unique people" />
              <Stat label="Payments" value={overview.contributionCount.toLocaleString()} />
              <Stat
                label="Last payment"
                value={overview.lastContributionAt ? formatDistanceToNow(overview.lastContributionAt) : "—"}
              />
              <Stat label="Fees" value={nairaText(overview.feesDeductedKobo)} hint="Deducted from contributions" money />
            </>
          )}
        </dl>
      </div>

      {overview.underReviewCount > 0 && (
        <Banner tone="info">
          {overview.underReviewCount === 1 ? "One payment is" : `${overview.underReviewCount} payments are`} being checked by
          Kolekto. {overview.underReviewCount === 1 ? "It is" : "They are"} not in any figure above until the check is finished.
        </Banner>
      )}
    </section>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
  money = false,
}: {
  label: string;
  value: string;
  hint?: string | undefined;
  tone?: "success" | "warning" | undefined;
  money?: boolean;
}) {
  const color =
    tone === "success" ? "text-[var(--color-success)]" : tone === "warning" ? "text-[var(--color-warning)]" : "text-[var(--color-text)]";
  return (
    <div className="flex flex-col gap-1 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] p-3.5">
      <dt className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-text-muted)]">{label}</dt>
      <dd className={`text-[22px] font-extrabold leading-7 tracking-[-0.02em] tabular-nums ${color}`}>
        {money ? <Money value={value} size="lg" weight="extrabold" /> : value}
      </dd>
      {hint && <dd className="text-xs leading-snug text-[var(--color-text-muted)]">{hint}</dd>}
    </div>
  );
}

/** A balance worth its own line: present and not zero. A string comparison, not arithmetic. */
function hasAmount(value: string | null): boolean {
  return value !== null && value !== "0";
}
