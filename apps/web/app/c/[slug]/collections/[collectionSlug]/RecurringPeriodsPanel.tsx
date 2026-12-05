"use client";

import type { PeriodRosterFilter } from "@kolekto/db";
import { formatNaira, formatPeriodDate, kobo, lagosCalendarDate } from "@kolekto/domain";
import {
  Banner,
  Button,
  Card,
  CardBody,
  Dialog,
  ProgressBar,
  Spinner,
  Table,
  Tbody,
  Td,
  TextField,
  Th,
  Thead,
  Tr,
} from "@kolekto/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { StatusBadge } from "../../../../../components/StatusBadge.tsx";
import { formatDistanceToNow } from "../../../../../lib/format.ts";
import { reminderSendFeedback } from "../../../../../lib/reminder-delivery.ts";
import { ReminderOutcomes } from "./ReminderOutcomes.tsx";
import {
  loadMemberHistoryAction,
  loadPeriodRosterAction,
  loadPeriodsAction,
  sendPeriodRemindersAction,
  type MemberHistoryRowView,
  type PeriodRosterRowView,
  type PeriodView,
} from "./recurring-actions.ts";

/**
 * A recurring plan, period by period (20261202100000).
 *
 * Who has paid which period, who is behind and by how much, and reminding
 * them. Every state, count and amount here comes from the database, derived
 * from payment records; this panel only shows the answer and sends the
 * organiser's selection, after a confirmation. The database re-checks each
 * member when the reminder is sent, so somebody who paid in the meantime is
 * skipped, and the email names what they owe at the moment it is sent.
 */

const FILTERS: { key: PeriodRosterFilter; label: string }[] = [
  { key: "all", label: "Everyone" },
  { key: "unpaid", label: "Not paid" },
  { key: "overdue", label: "Overdue" },
  { key: "pending", label: "In progress" },
  { key: "paid", label: "Paid" },
  { key: "exempt", label: "Exempt" },
  { key: "missed_2", label: "Missed 2 or more" },
];

const BLOCKED: Record<NonNullable<PeriodRosterRowView["blockedReason"]>, string> = {
  nothing_owed: "Nothing owed",
  member_unavailable: "No longer a member",
  opted_out: "Opted out of reminders",
  no_contact: "No email or Kolekto account",
  cooldown: "Reminded in the last 24 hours",
};

const PHASE_LABEL: Record<PeriodView["phase"], string> = {
  previous: "Past",
  current: "Current",
  upcoming: "Upcoming",
};

const naira = (value: string): string => formatNaira(kobo(value));

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

/** What a badge says for one row: a failed last checkout on an unpaid period is "Payment failed". */
function badgeValue(state: string, lastAttemptFailed: boolean): string {
  return lastAttemptFailed && (state === "due" || state === "overdue") ? "failed" : state;
}

function defaultPeriod(periods: PeriodView[]): string | null {
  const opened = periods.filter((p) => p.opened);
  return (
    opened.find((p) => p.phase === "current")?.cycleKey ??
    opened[opened.length - 1]?.cycleKey ??
    periods[0]?.cycleKey ??
    null
  );
}

export function RecurringPeriodsPanel({
  slug,
  collectionSlug,
  canRemind,
  collectionActive,
}: {
  slug: string;
  collectionSlug: string;
  /** reminder.send on this collection. The database checks it again. */
  canRemind: boolean;
  collectionActive: boolean;
}) {
  const [periods, setPeriods] = useState<PeriodView[] | null>(null);
  const [cycleKey, setCycleKey] = useState<string | null>(null);
  const [filter, setFilter] = useState<PeriodRosterFilter>("all");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<PeriodRosterRowView[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(50);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<PeriodRosterRowView[] | null>(null);
  const [history, setHistory] = useState<{ row: PeriodRosterRowView; items: MemberHistoryRowView[] | null } | null>(null);
  const [key, setKey] = useState(newKey);
  const [message, setMessage] = useState<{ tone: "danger" | "success" | "info"; text: string } | null>(null);
  const [outcomesKey, setOutcomesKey] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [noticeAttested, setNoticeAttested] = useState<boolean | null>(null);
  const [isPending, startTransition] = useTransition();
  const [rosterLoading, startRoster] = useTransition();

  const loadPeriods = useCallback(() => {
    startTransition(async () => {
      const result = await loadPeriodsAction(slug, collectionSlug);
      if (result.error || !result.periods) {
        setLoadError(result.error ?? "The periods could not be loaded.");
        return;
      }
      setLoadError(null);
      setPeriods(result.periods);
      setNoticeAttested(result.emailNoticeAttested ?? null);
      setCycleKey((current) =>
        current && result.periods!.some((p) => p.cycleKey === current) ? current : defaultPeriod(result.periods!),
      );
    });
  }, [slug, collectionSlug]);

  useEffect(loadPeriods, [loadPeriods]);

  const period = useMemo(() => periods?.find((p) => p.cycleKey === cycleKey) ?? null, [periods, cycleKey]);

  // Only the newest roster request may write the table: switching period, filter or search
  // quickly left an older, slower answer landing last and showing the wrong period's rows.
  const rosterRequest = useRef(0);

  const loadRoster = useCallback(() => {
    // A period not opened yet has nobody on it; its roster is not shown.
    if (!period?.opened) return;
    const request = ++rosterRequest.current;
    startRoster(async () => {
      const result = await loadPeriodRosterAction(slug, collectionSlug, {
        cycleKey: period.cycleKey,
        filter,
        search: query,
        offset,
      });
      if (request !== rosterRequest.current) return;
      if (result.error) {
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      setRows(result.rows ?? []);
      setTotal(result.total ?? 0);
      setPageSize(result.pageSize ?? 50);
    });
  }, [slug, collectionSlug, period, filter, query, offset]);

  useEffect(loadRoster, [loadRoster]);

  // Search as the officer types (Enter still works), once they pause.
  useEffect(() => {
    const next = search.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      setOffset(0);
      setQuery(next);
    }, 350);
    return () => clearTimeout(timer);
  }, [search, query]);

  function choosePeriod(next: string): void {
    setCycleKey(next);
    setRows([]);
    setTotal(0);
    setOffset(0);
    setSelected(new Set());
    setMessage(null);
  }

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function openHistory(row: PeriodRosterRowView): void {
    setHistory({ row, items: null });
    startTransition(async () => {
      const result = await loadMemberHistoryAction(slug, collectionSlug, row.memberId);
      if (result.error) {
        setHistory(null);
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      setHistory({ row, items: result.rows ?? [] });
    });
  }

  function send(targets: PeriodRosterRowView[]): void {
    if (!period) return;
    setMessage(null);
    startTransition(async () => {
      const result = await sendPeriodRemindersAction(slug, collectionSlug, {
        memberIds: targets.map((t) => t.memberId),
        cycleKey: period.cycleKey,
        idempotencyKey: key,
      });
      setConfirm(null);
      setHistory(null);
      setKey(newKey());
      if (result.error) {
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      // 20261204100100: clicking only QUEUES the reminder; "Recent reminders"
      // below shows what then happened to each one.
      const feedback = reminderSendFeedback(
        { queued: result.sent ?? 0, skipped: result.skipped! },
        { paidLabel: "paid in the meantime", ineligibleLabel: "no longer on this plan", periodLabel: period.label },
      );
      setMessage(
        noticeAttested === false && (result.sent ?? 0) > 0
          ? { ...feedback, tone: "info", text: `${feedback.text} Emails are not sent until the member notice is confirmed in Settings; members with a Kolekto account still get it in their inbox.` }
          : feedback,
      );
      setSelected(new Set());
      setOutcomesKey((k) => k + 1);
      loadRoster();
    });
  }

  if (loadError) return <Banner tone="danger">{loadError}</Banner>;
  if (!periods) {
    return (
      <div className="flex justify-center py-8">
        <Spinner label="Loading periods" />
      </div>
    );
  }
  if (periods.length === 0 || !period) {
    return (
      <Banner tone="info">
        No period yet. The first one opens on the plan&apos;s start date, and each member is asked for it then.
      </Banner>
    );
  }

  const index = periods.findIndex((p) => p.cycleKey === period.cycleKey);
  const previous = periods[index - 1];
  const next = periods[index + 1];
  const expected = BigInt(period.expectedKobo);
  const collected = BigInt(period.collectedKobo);
  const ratio = expected > 0n ? Number((collected * 10_000n) / expected) / 10_000 : 0; // invariant-allow: a display ratio, not money
  const canSend = canRemind && collectionActive;
  const selectedRows = rows.filter((r) => selected.has(r.memberId));
  const remindableOnPage = rows.filter((r) => r.canRemind);

  return (
    <div className="flex flex-col gap-4">
      {/* ── Period selector ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          aria-label="Previous period"
          disabled={!previous}
          onClick={() => previous && choosePeriod(previous.cycleKey)}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-[var(--color-text-muted)] sm:max-w-xs">
          Period
          <select
            aria-label="Period"
            className="rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3 py-2 text-sm text-[var(--color-text)]"
            value={period.cycleKey}
            onChange={(event) => choosePeriod(event.target.value)}
          >
            {periods.map((p) => (
              <option key={p.cycleKey} value={p.cycleKey}>
                {p.label} · {PHASE_LABEL[p.phase]}
                {p.opened ? "" : " (not open yet)"}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="sm"
          variant="secondary"
          aria-label="Next period"
          disabled={!next}
          onClick={() => next && choosePeriod(next.cycleKey)}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>

      {/* ── This period at a glance ─────────────────────────────────────── */}
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold text-[var(--color-text)]">{period.label}</h3>
            <p className="text-xs text-[var(--color-text-muted)]">
              {formatPeriodDate(period.periodStart)} – {formatPeriodDate(period.periodEnd)} · due{" "}
              {formatPeriodDate(period.dueOn)}
              {period.overdueAfter !== period.dueOn && ` · overdue after ${formatPeriodDate(period.overdueAfter)}`}
            </p>
          </div>
          {period.opened ? (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Figure label="Expected" value={naira(period.expectedKobo)} />
                <Figure label="Collected" value={naira(period.collectedKobo)} />
                <Figure label="Outstanding" value={naira(period.outstandingKobo)} />
              </div>
              <ProgressBar value={ratio} label={`Collected for ${period.label}`} />
              <p className="text-xs text-[var(--color-text-muted)]">
                {period.paidCount} of {period.expectedCount} paid · {period.dueCount} due · {period.overdueCount} overdue
                {period.pendingCount > 0 && ` · ${period.pendingCount} payment${period.pendingCount === 1 ? "" : "s"} in progress`}
                {period.exemptCount > 0 && ` · ${period.exemptCount} exempt`}
              </p>
            </>
          ) : (
            <p className="text-sm text-[var(--color-text-muted)]">
              Opens on {formatPeriodDate(period.periodStart)}. Members are asked for it then — nobody owes anything for it
              yet.
            </p>
          )}
        </CardBody>
      </Card>

      {message && <Banner tone={message.tone}>{message.text}</Banner>}
      {canRemind && (
        <ReminderOutcomes
          slug={slug}
          collectionSlug={collectionSlug}
          refreshKey={outcomesKey}
          periodLabel={(key) => periods.find((p) => p.cycleKey === key)?.label ?? null}
        />
      )}
      {period.opened && !collectionActive && (
        <Banner tone="info">Reminders can be sent while the plan is taking payments.</Banner>
      )}
      {period.opened && canSend && noticeAttested === false && (
        <Banner tone="warning">
          Reminder emails are not sent until this community confirms its member notice.{" "}
          <Link href={`/c/${slug}/settings`} className="font-medium underline">
            Confirm it in Settings → Notifications
          </Link>
          .
        </Banner>
      )}
      {period.opened && collectionActive && !canRemind && (
        <Banner tone="info">Sending reminders needs the reminder permission (owner, admin, treasurer or collector).</Banner>
      )}

      {/* ── Who has paid this period ────────────────────────────────────── */}
      {period.opened && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter members">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === f.key}
                  onClick={() => {
                    setFilter(f.key);
                    setOffset(0);
                    setSelected(new Set());
                  }}
                  className={
                    filter === f.key
                      ? "rounded-[var(--radius-pill)] border border-[var(--color-primary)] bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-primary-fg)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                      : "rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                setOffset(0);
                setQuery(search.trim());
              }}
            >
              <TextField
                label="Search by name or member ID"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </form>

            {canSend && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={selectedRows.length === 0} onClick={() => setConfirm(selectedRows)}>
                  Remind selected ({selectedRows.length})
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={remindableOnPage.length === 0}
                  onClick={() => setConfirm(remindableOnPage)}
                >
                  Remind everyone unpaid on this page ({remindableOnPage.length})
                </Button>
              </div>
            )}

            {rosterLoading && rows.length === 0 ? (
              <Spinner label="Loading" />
            ) : rows.length === 0 ? (
              <p className="text-sm text-[var(--color-text-muted)]">Nobody here.</p>
            ) : (
              <Table data-responsive>
                <Thead>
                  <tr>
                    {canSend && (
                      <Th>
                        <span className="sr-only">Select</span>
                      </Th>
                    )}
                    <Th>Member</Th>
                    <Th>Expected</Th>
                    <Th>Paid</Th>
                    <Th>Status</Th>
                    <Th>Paid on</Th>
                    <Th>Across the plan</Th>
                    <Th>
                      <span className="sr-only">Actions</span>
                    </Th>
                  </tr>
                </Thead>
                <Tbody>
                  {rows.map((r) => (
                    <Tr key={r.memberId}>
                      {canSend && (
                        <Td data-label="Select">
                          <input
                            type="checkbox"
                            aria-label={`Select ${r.fullName}`}
                            className="h-4 w-4"
                            disabled={!r.canRemind}
                            checked={selected.has(r.memberId)}
                            onChange={() => toggle(r.memberId)}
                          />
                        </Td>
                      )}
                      <Td data-label="Member">
                        <span className="flex flex-col">
                          <span className="font-medium">{r.fullName}</span>
                          {r.memberCode && (
                            <span className="font-mono text-xs text-[var(--color-text-muted)]">{r.memberCode}</span>
                          )}
                        </span>
                      </Td>
                      <Td data-label="Expected" className="tabular-nums">
                        {naira(r.expectedKobo)}
                      </Td>
                      <Td data-label="Paid" className="tabular-nums">
                        {naira(r.paidKobo)}
                      </Td>
                      <Td data-label="Status">
                        <StatusBadge domain="period" value={badgeValue(r.state, r.lastAttemptFailed)} />
                      </Td>
                      <Td data-label="Paid on" className="text-xs text-[var(--color-text-muted)]">
                        {r.paidAt ? formatPeriodDate(lagosCalendarDate(new Date(r.paidAt))) : "—"}
                      </Td>
                      <Td data-label="Across the plan" className="text-xs text-[var(--color-text-muted)]">
                        {/* One wrapper: on phones the cell is a flex row, which would line these up side by side. */}
                        <span className="block">
                          {r.outstandingCount > 0
                            ? `${naira(r.outstandingKobo)} owed · ${r.outstandingCount} period${r.outstandingCount === 1 ? "" : "s"}`
                            : "Up to date"}
                          {r.missedCount > 0 && (
                            <span className="block text-[var(--color-danger-text)]">
                              {r.missedCount} overdue
                            </span>
                          )}
                          {r.lastRemindedAt && <span className="block">Reminded {formatDistanceToNow(r.lastRemindedAt)}</span>}
                          {r.blockedReason && r.blockedReason !== "nothing_owed" && (
                            <span className="block">{BLOCKED[r.blockedReason]}</span>
                          )}
                        </span>
                      </Td>
                      <Td data-label="Actions">
                        <span className="flex flex-wrap gap-1">
                          <Button size="sm" variant="ghost" onClick={() => openHistory(r)}>
                            History
                          </Button>
                          {canSend && r.canRemind && (
                            <Button size="sm" variant="secondary" onClick={() => setConfirm([r])}>
                              Remind
                            </Button>
                          )}
                        </span>
                      </Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            )}

            {total > pageSize && (
              <div className="flex items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]">
                <span>
                  {offset + 1}–{Math.min(offset + pageSize, total)} of {total}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - pageSize))}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={offset + pageSize >= total}
                    onClick={() => setOffset(offset + pageSize)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {/* ── Confirm a reminder ──────────────────────────────────────────── */}
      {confirm && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={`Remind ${confirm.length} member${confirm.length === 1 ? "" : "s"} about ${period.label}?`}
        >
          <div className="flex flex-col gap-3 text-sm text-[var(--color-text)]">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>
                Period: {period.label}, due {formatPeriodDate(period.dueOn)}.
              </li>
              <li>
                {confirm.length === 1
                  ? `${confirm[0]!.fullName} owes ${naira(confirm[0]!.expectedKobo)} for it.`
                  : `They owe ${naira(
                      confirm.reduce((sum, r) => sum + BigInt(r.expectedKobo), 0n).toString(),
                    )} for it between them.`}
              </li>
              <li>The email names the period, the amount, the due date and a link to pay.</li>
            </ul>
            <p className="text-xs text-[var(--color-text-muted)]">
              Kolekto checks again when it sends: anyone who has paid by then is skipped. Each member can be reminded once
              every 24 hours, and members who opted out get no email.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button loading={isPending} onClick={() => send(confirm)}>
                Send reminder
              </Button>
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                Go back
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* ── One member's history ────────────────────────────────────────── */}
      {history && (
        <Dialog open onClose={() => setHistory(null)} title={history.row.fullName} description="Every period of this plan.">
          {history.items === null ? (
            <Spinner label="Loading history" />
          ) : (
            <HistoryBody
              items={history.items}
              canRemind={canSend && history.row.canRemind}
              onRemind={() => {
                setHistory(null);
                setConfirm([history.row]);
              }}
            />
          )}
        </Dialog>
      )}
    </div>
  );
}

function HistoryBody({
  items,
  canRemind,
  onRemind,
}: {
  items: MemberHistoryRowView[];
  canRemind: boolean;
  onRemind: () => void;
}) {
  const included = items.filter((i) => i.included && i.state !== "exempt" && i.state !== "waived");
  const paid = included.filter((i) => i.state === "paid").length;
  const overdue = included.filter((i) => i.state === "overdue").length;
  const owed = included
    .filter((i) => i.state === "due" || i.state === "overdue")
    .reduce((sum, i) => sum + BigInt(i.expectedKobo), 0n);

  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="grid grid-cols-3 gap-2">
        <Figure label="Paid" value={`${paid} of ${included.length}`} />
        <Figure label="Overdue" value={String(overdue)} />
        <Figure label="Owed now" value={naira(owed.toString())} />
      </div>
      <ul className="flex max-h-80 flex-col divide-y divide-[var(--color-border)] overflow-y-auto">
        {[...items].reverse().map((i) => (
          <li key={i.cycleKey} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="flex flex-col">
              <span className="font-medium text-[var(--color-text)]">{i.label}</span>
              <span className="text-xs text-[var(--color-text-muted)]">
                {i.included ? `${naira(i.expectedKobo)} · due ${formatPeriodDate(i.dueOn)}` : "Not asked for this period"}
                {i.paidAt && ` · paid ${formatPeriodDate(lagosCalendarDate(new Date(i.paidAt)))}`}
                {i.paymentReference && ` · ${i.paymentReference}`}
              </span>
            </span>
            <StatusBadge domain="period" value={i.state} />
          </li>
        ))}
      </ul>
      {canRemind && (
        <div className="flex justify-end">
          <Button size="sm" onClick={onRemind}>
            Remind about this period
          </Button>
        </div>
      )}
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
      <p className="text-xs text-[var(--color-text-muted)]">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-[var(--color-text)]">{value}</p>
    </div>
  );
}
