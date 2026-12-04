"use client";

import { Banner, Button, Card, CardBody, Dialog, Spinner, TextField } from "@kolekto/ui";
import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { formatDistanceToNow } from "../../../../../lib/format.ts";
import {
  loadRemindersAction,
  sendRemindersAction,
  type ReminderRowView,
  type ReminderSummaryView,
} from "./money-actions.ts";
import { StatusBadge } from "../../../../../components/StatusBadge.tsx";
import { describeReminderState, reminderSendFeedback } from "../../../../../lib/reminder-delivery.ts";
import { ReminderOutcomes } from "./ReminderOutcomes.tsx";

/**
 * Payment reminders to members who have not paid (design:
 * docs/product/COLLECTION-LEDGER-SETTLEMENT-WITHDRAWALS-REMINDERS.md §7).
 *
 * Who has paid, who can be reminded and why not are all decided by the
 * database; this panel shows the answer and sends the organiser's selection.
 * Nothing is sent without a confirmation, nothing is sent automatically, and a
 * member reminded in the last 24 hours cannot be reminded again.
 */

type Filter = "unpaid" | "reminded" | "paid" | "all";
const PAGE = 50;

const BLOCKED: Record<NonNullable<ReminderRowView["blockedReason"]>, string> = {
  paid: "Paid",
  exempt: "Exempt",
  opted_out: "Opted out of reminders",
  no_contact: "No email or Kolekto account",
  cooldown: "Reminded in the last 24 hours",
};

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export function RemindersPanel({ slug, collectionSlug }: { slug: string; collectionSlug: string }) {
  const [filter, setFilter] = useState<Filter>("unpaid");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [summary, setSummary] = useState<ReminderSummaryView | null>(null);
  const [rows, setRows] = useState<ReminderRowView[]>([]);
  const [total, setTotal] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [key, setKey] = useState(newKey);
  const [message, setMessage] = useState<{ tone: "danger" | "success" | "info"; text: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [outcomesKey, setOutcomesKey] = useState(0);

  const load = useCallback(() => {
    startTransition(async () => {
      const result = await loadRemindersAction(slug, collectionSlug, { filter, search: query, offset });
      if (result.error || !result.summary) {
        setLoadError(result.error ?? "Reminders could not be loaded.");
        return;
      }
      setLoadError(null);
      setSummary(result.summary);
      setRows(result.rows ?? []);
      setTotal(result.total ?? 0);
    });
  }, [slug, collectionSlug, filter, query, offset]);

  useEffect(load, [load]);

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function send(ids: string[]): void {
    setMessage(null);
    startTransition(async () => {
      const result = await sendRemindersAction(slug, collectionSlug, { memberIds: ids, idempotencyKey: key });
      setConfirm(null);
      setKey(newKey());
      if (result.error) {
        setMessage({ tone: "danger", text: result.error });
        return;
      }
      // 20261204100100: clicking only QUEUES the reminder; what happened to it
      // is shown under "Recent reminders" once the worker has handled it.
      setMessage(reminderSendFeedback({ queued: result.sent ?? 0, skipped: result.skipped! }));
      setSelected(new Set());
      setOutcomesKey((k) => k + 1);
      load();
    });
  }

  if (loadError) return <Banner tone="danger">{loadError}</Banner>;
  if (!summary) {
    return (
      <div className="flex justify-center py-8">
        <Spinner label="Loading reminders" />
      </div>
    );
  }

  if (!summary.supported) {
    return (
      <Banner tone="info">
        {summary.unsupportedReason === "recurring_collection"
          ? "Payment reminders for recurring collections are not available yet."
          : "This collection is open to anyone with the link, so there is no member list to remind."}
      </Banner>
    );
  }

  const remindableOnPage = rows.filter((r) => r.canRemind).map((r) => r.memberId);
  const canSend = summary.canSend && summary.collectionActive;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Count label="Members" value={summary.eligibleCount} />
        <Count label="Paid" value={summary.paidCount} />
        <Count label="Not paid" value={summary.unpaidCount} />
        <Count label="Can be reminded now" value={summary.remindableNowCount} />
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">
        {summary.remindersSent === 0
          ? "No reminders sent yet."
          : `${summary.remindersSent} reminder${summary.remindersSent === 1 ? "" : "s"} requested${summary.lastSentAt ? `, last ${formatDistanceToNow(summary.lastSentAt)}` : ""}.`}{" "}
        A reminder goes to the member&apos;s Kolekto inbox if they have an account, and by email unless they opted out.
        Each member can be reminded at most once a day; a reminder that could not be delivered does not count.
        {summary.exemptCount > 0 && ` ${summary.exemptCount} exempt member${summary.exemptCount === 1 ? " is" : "s are"} never reminded.`}
      </p>

      {!summary.collectionActive && <Banner tone="info">Reminders can be sent while the collection is taking payments.</Banner>}
      {canSend && summary.emailNoticeAttested === false && (
        <Banner tone="warning">
          Reminder emails are not sent until this community confirms its member notice; members with a Kolekto account
          still get the reminder in their inbox.{" "}
          <Link href={`/c/${slug}/settings`} className="font-medium underline">
            Confirm it in Settings → Notifications
          </Link>
          .
        </Banner>
      )}
      {summary.collectionActive && !summary.canSend && (
        <Banner tone="info">Sending reminders needs the reminder permission (owner, admin, treasurer or collector).</Banner>
      )}
      {message && <Banner tone={message.tone}>{message.text}</Banner>}
      <ReminderOutcomes slug={slug} collectionSlug={collectionSlug} refreshKey={outcomesKey} />

      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter members">
            {(["unpaid", "reminded", "paid", "all"] as const).map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => {
                  setFilter(f);
                  setOffset(0);
                  setSelected(new Set());
                }}
                className={
                  filter === f
                    ? "rounded-[var(--radius-pill)] border border-[var(--color-primary)] bg-[var(--color-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-primary-fg)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                    : "rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                }
              >
                {{ unpaid: "Not paid", reminded: "Reminded", paid: "Paid", all: "Everyone" }[f]}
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
            <TextField label="Search by name or member ID" value={search} onChange={(event) => setSearch(event.target.value)} />
          </form>

          {canSend && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={selected.size === 0} onClick={() => setConfirm([...selected])}>
                Remind selected ({selected.size})
              </Button>
              <Button size="sm" variant="secondary" disabled={remindableOnPage.length === 0} onClick={() => setConfirm(remindableOnPage)}>
                Remind everyone on this page ({remindableOnPage.length})
              </Button>
            </div>
          )}

          {isPending && rows.length === 0 ? (
            <Spinner label="Loading" />
          ) : rows.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">Nobody here.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-[var(--color-border)]">
              {rows.map((r) => (
                <li key={r.memberId} className="flex items-start gap-3 py-2">
                  {canSend && (
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.fullName}`}
                      className="mt-1 h-4 w-4"
                      disabled={!r.canRemind}
                      checked={selected.has(r.memberId)}
                      onChange={() => toggle(r.memberId)}
                    />
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-[var(--color-text)]">{r.fullName}</span>
                      {r.memberCode && <span className="font-mono text-xs text-[var(--color-text-muted)]">{r.memberCode}</span>}
                      <StatusBadge domain="reminder" value={r.paid ? "paid" : r.exempt ? "exempt" : "unpaid"} />
                    </div>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      {r.reminderCount > 0
                        ? `Reminder requested ${r.reminderCount}×${r.lastRemindedAt ? ` · last ${formatDistanceToNow(r.lastRemindedAt)}` : ""}${r.lastEmailStatus ? ` · ${describeReminderState(r.lastEmailStatus)?.text ?? r.lastEmailStatus}` : ""}`
                        : "Not reminded"}
                      {r.blockedReason && r.blockedReason !== "paid" && r.blockedReason !== "exempt" && ` · ${BLOCKED[r.blockedReason]}`}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {total > PAGE && (
            <div className="flex items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]">
              <span>
                {offset + 1}–{Math.min(offset + PAGE, total)} of {total}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                  Previous
                </Button>
                <Button size="sm" variant="secondary" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      {confirm && (
        <Dialog open onClose={() => setConfirm(null)} title={`Remind ${confirm.length} member${confirm.length === 1 ? "" : "s"}?`}>
          <div className="flex flex-col gap-3 text-sm text-[var(--color-text)]">
            <p>
              They will be told they haven&apos;t contributed to this collection yet, with a link to pay. Anyone who has paid
              by the time it is sent is skipped automatically.
            </p>
            <p className="text-xs text-[var(--color-text-muted)]">
              Each member can be reminded once every 24 hours. Members who opted out of reminders get no email.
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
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
      <p className="text-xs text-[var(--color-text-muted)]">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-[var(--color-text)]">{value.toLocaleString()}</p>
    </div>
  );
}
