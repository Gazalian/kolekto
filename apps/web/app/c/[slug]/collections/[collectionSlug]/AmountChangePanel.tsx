"use client";

import type { Collection } from "@kolekto/db";
import { formatNaira, fromNaira, kobo } from "@kolekto/domain";
import { Banner, Button, Dialog, TextAreaField } from "@kolekto/ui";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { formatDistanceToNow } from "../../../../../lib/format.ts";
import {
  cancelAmountChangeAction,
  decideAmountChangeAction,
  loadAmountChangesAction,
  requestAmountChangeAction,
  type AmountChangeView,
} from "../actions.ts";
import { AmountField } from "../AmountField.tsx";

/**
 * A published recurring plan's amount, under a second approver
 * (20261203100000, collection.change_amount, PRD 17.5).
 *
 * One officer asks; a different officer holding the same permission approves
 * or rejects; the requester may withdraw. An approved amount applies from the
 * next period that opens — periods already open keep theirs. The database
 * decides every rule (who may ask, who may decide, not the same person, one
 * pending request); this panel shows the record and sends the choice.
 */

const naira = (value: string): string => formatNaira(kobo(value));

const STATUS_LABEL: Record<AmountChangeView["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Withdrawn",
};

export function AmountChangePanel({
  slug,
  collection,
  currentAmountKobo,
  canRequest,
}: {
  slug: string;
  collection: Collection;
  currentAmountKobo: string;
  canRequest: boolean;
}) {
  const router = useRouter();
  const [requests, setRequests] = useState<AmountChangeView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<null | { kind: "request" } | { kind: "decide"; approve: boolean; request: AmountChangeView }>(null);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const load = useCallback(() => {
    startTransition(async () => {
      const result = await loadAmountChangesAction(collection.id);
      if (result.error) {
        setLoadError(result.error);
        return;
      }
      setLoadError(null);
      setRequests(result.requests ?? []);
    });
  }, [collection.id]);

  useEffect(load, [load]);

  let proposedKobo: bigint | null = null;
  let amountProblem: string | null = null;
  if (amount.trim()) {
    try {
      proposedKobo = fromNaira(amount);
      if (proposedKobo <= 0n) amountProblem = "The amount must be more than ₦0.";
      else if (proposedKobo === BigInt(currentAmountKobo)) amountProblem = "That is already the amount.";
    } catch {
      amountProblem = "Enter the amount in naira, like 5000.";
    }
  }

  function done(text: string): void {
    setMessage({ tone: "success", text });
    setConfirm(null);
    setAsking(false);
    setAmount("");
    setReason("");
    setNote("");
    load();
    router.refresh();
  }

  const pending = requests?.find((r) => r.status === "pending") ?? null;
  const history = (requests ?? []).filter((r) => r.status !== "pending").slice(0, 5);

  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] p-4" aria-label="Amount per period">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[var(--color-text)]">Amount per period</h3>
        <p className="text-base font-semibold tabular-nums text-[var(--color-text)]">{naira(currentAmountKobo)}</p>
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">
        Changing the amount needs two people: one asks, another officer who can change amounts approves. It then applies
        from the next period that opens. Periods already open keep their amount.
      </p>
      {message && <Banner tone={message.tone}>{message.text}</Banner>}
      {loadError && <Banner tone="danger">{loadError}</Banner>}

      {pending && (
        <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-3 text-sm">
          <p className="font-medium text-[var(--color-warning-text)]">
            {STATUS_LABEL.pending}: {naira(pending.currentAmountKobo)} → {naira(pending.proposedAmountKobo)}
          </p>
          <p className="text-xs text-[var(--color-text-muted)]">
            Asked by {pending.requestedByMe ? "you" : (pending.requestedByName ?? "an officer")}{" "}
            {formatDistanceToNow(pending.requestedAt)}
            {pending.reason ? ` — “${pending.reason}”` : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            {pending.canDecide && (
              <>
                <Button size="sm" onClick={() => setConfirm({ kind: "decide", approve: true, request: pending })}>
                  Approve
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "decide", approve: false, request: pending })}>
                  Reject
                </Button>
              </>
            )}
            {pending.requestedByMe && (
              <Button
                size="sm"
                variant="ghost"
                loading={isPending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await cancelAmountChangeAction(slug, collection.slug, pending.requestId);
                    if (result.error) setMessage({ tone: "danger", text: result.error });
                    else done("Request withdrawn. The amount is unchanged.");
                  })
                }
              >
                Withdraw request
              </Button>
            )}
            {!pending.canDecide && !pending.requestedByMe && (
              <p className="text-xs text-[var(--color-text-muted)]">An officer who can change amounts has to decide.</p>
            )}
            {pending.requestedByMe && (
              <p className="text-xs text-[var(--color-text-muted)]">Another officer who can change amounts has to approve it.</p>
            )}
          </div>
        </div>
      )}

      {canRequest && !pending && !asking && requests !== null && (
        <div>
          <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>
            Request a new amount
          </Button>
        </div>
      )}

      {asking && (
        <div className="flex flex-col gap-3">
          <AmountField
            label="New amount per period"
            value={amount}
            required
            onValueChange={setAmount}
            {...(amountProblem ? { error: amountProblem } : {})}
          />
          <TextAreaField
            label="Why (shown to the approver)"
            value={reason}
            maxLength={500}
            onChange={(event) => setReason(event.target.value)}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={proposedKobo === null || amountProblem !== null} onClick={() => setConfirm({ kind: "request" })}>
              Review request
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-[var(--color-text-muted)]">Earlier amount changes</summary>
          <ul className="mt-2 flex flex-col gap-2">
            {history.map((r) => (
              <li key={r.requestId} className="text-xs text-[var(--color-text-muted)]">
                <span className="font-medium text-[var(--color-text)]">
                  {naira(r.currentAmountKobo)} → {naira(r.proposedAmountKobo)}
                </span>{" "}
                · {STATUS_LABEL[r.status]}
                {r.decidedByName && r.status !== "cancelled" ? ` by ${r.decidedByName}` : ""}
                {r.decidedAt ? `, ${formatDistanceToNow(r.decidedAt)}` : ""} · asked by {r.requestedByName ?? "an officer"}
                {r.appliesFromCycleKey ? ` · from period ${r.appliesFromCycleKey}` : ""}
                {r.decisionNote ? ` · “${r.decisionNote}”` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}

      {confirm?.kind === "request" && proposedKobo !== null && (
        <Dialog open onClose={() => setConfirm(null)} title="Ask for a new amount?" description="Nothing changes until another officer approves.">
          <div className="flex flex-col gap-3 text-sm text-[var(--color-text)]">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>
                {naira(currentAmountKobo)} → {formatNaira(kobo(proposedKobo))} per period
                {proposedKobo > BigInt(currentAmountKobo) ? " (an increase)" : " (a reduction)"}.
              </li>
              <li>Another officer who can change amounts must approve it. You cannot approve your own request.</li>
              <li>Once approved, it applies from the next period that opens. Periods already open keep their amount.</li>
            </ul>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                Go back
              </Button>
              <Button
                loading={isPending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await requestAmountChangeAction(slug, collection.slug, {
                      collectionId: collection.id,
                      amount,
                      reason,
                    });
                    if (result.error) {
                      setConfirm(null);
                      setMessage({ tone: "danger", text: result.error });
                    } else done("Requested. Another officer has to approve it before anything changes.");
                  })
                }
              >
                Send for approval
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {confirm?.kind === "decide" && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={confirm.approve ? "Approve the new amount?" : "Reject the new amount?"}
          description={`${naira(confirm.request.currentAmountKobo)} → ${naira(confirm.request.proposedAmountKobo)} per period`}
        >
          <div className="flex flex-col gap-3 text-sm text-[var(--color-text)]">
            {confirm.approve ? (
              <ul className="flex list-disc flex-col gap-1 pl-5">
                <li>It applies from the next period that opens, for everyone asked for that period.</li>
                <li>Periods already open — and anything already paid — do not change.</li>
                <li>Your approval is recorded in the activity log with your name.</li>
              </ul>
            ) : (
              <p>The amount stays {naira(confirm.request.currentAmountKobo)}. Your decision is recorded with your name.</p>
            )}
            <TextAreaField label="Note (optional)" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(null)}>
                Go back
              </Button>
              <Button
                variant={confirm.approve ? "primary" : "danger"}
                loading={isPending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await decideAmountChangeAction(slug, collection.slug, {
                      requestId: confirm.request.requestId,
                      approve: confirm.approve,
                      note,
                    });
                    if (result.error) {
                      setConfirm(null);
                      setMessage({ tone: "danger", text: result.error });
                    } else
                      done(
                        result.outcome === "approved"
                          ? "Approved. The new amount applies from the next period that opens."
                          : "Rejected. The amount is unchanged.",
                      );
                  })
                }
              >
                {confirm.approve ? "Approve" : "Reject"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
