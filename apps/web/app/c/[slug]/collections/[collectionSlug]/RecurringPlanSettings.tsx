"use client";

import type { Collection, CollectionCycleRow, CollectionRecurrence } from "@kolekto/db";
import {
  describeDueDate,
  describeFrequency,
  describePlanEnd,
  formatNaira,
  formatPeriodDate,
  kobo,
  type Kobo,
  lagosCalendarDate,
  planPeriods,
  type RecurrencePlan,
} from "@kolekto/domain";
import { Banner, Button, Card, CardBody, Dialog } from "@kolekto/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { openCollectionCycleAction, setCollectionRecurrenceAction, updateRecurringPlanAction } from "../actions.ts";
import { IntegerField } from "../IntegerField.tsx";
import { draftPlan, RecurrenceEditor, recurrenceProblems, type RecurrenceDraft } from "../RecurrenceEditor.tsx";
import { integerProblem, QUANTITY_RANGES } from "../numeric-input.ts";
import { AmountChangePanel } from "./AmountChangePanel.tsx";

/**
 * Settings for a recurring plan (20261202100000).
 *
 * Draft: the whole schedule, as in the wizard. Published: frequency and start
 * are fixed (periods already exist on them); due date, grace and end can
 * change for periods not opened yet, after a confirmation that names the
 * period the change starts from. The amount changes only with a second
 * approver (AmountChangePanel, 20261203100000). A period already open keeps
 * the amount, due date and grace it opened with — the database enforces this.
 */

function nairaFromKobo(value: number | null): string {
  if (value === null) return "";
  const total = BigInt(value);
  const whole = total / 100n;
  const remainder = total % 100n;
  return remainder === 0n ? whole.toString() : `${whole}.${remainder.toString().padStart(2, "0")}`;
}

function draftFrom(recurrence: CollectionRecurrence | null): RecurrenceDraft {
  return {
    frequency: recurrence?.frequency ?? "monthly",
    intervalCount: String(recurrence?.interval_count ?? 1),
    startsOn: recurrence?.starts_on ?? "",
    dueAfterDays: String(recurrence?.due_after_days ?? 0),
    graceDays: String(recurrence?.grace_days ?? 0),
    endMode: recurrence?.period_count ? "count" : recurrence?.ends_on ? "date" : "none",
    endsOn: recurrence?.ends_on ?? "",
    periodCount: recurrence?.period_count ? String(recurrence.period_count) : "",
  };
}

function planFrom(recurrence: CollectionRecurrence): RecurrencePlan {
  return {
    frequency: recurrence.frequency,
    intervalCount: recurrence.interval_count,
    startsOn: recurrence.starts_on,
    dueAfterDays: recurrence.due_after_days,
    graceDays: recurrence.grace_days ?? 0,
    endsOn: recurrence.ends_on,
    periodCount: recurrence.period_count,
  };
}

function termsInput(collectionId: string, draft: RecurrenceDraft) {
  return {
    collectionId,
    dueAfterDays: Number(draft.dueAfterDays) || 0,
    graceDays: Number(draft.graceDays) || 0,
    endsOn: draft.endMode === "date" && draft.endsOn ? draft.endsOn : null,
    periodCount: draft.endMode === "count" && draft.periodCount ? Number(draft.periodCount) : null,
  };
}

export function RecurringPlanSettings({
  slug,
  collection,
  recurrence,
  cycles,
  canChangeAmount = false,
}: {
  slug: string;
  collection: Collection;
  recurrence: CollectionRecurrence | null;
  cycles: CollectionCycleRow[];
  /** collection.change_amount: may ask for (and approve someone else's) amount change. The database decides. */
  canChangeAmount?: boolean;
}) {
  const router = useRouter();
  const isDraft = collection.status === "draft";
  const isFinished = collection.status === "closed" || collection.status === "archived";
  const today = lagosCalendarDate(new Date());

  const [draft, setDraft] = useState<RecurrenceDraft>(() => draftFrom(recurrence));
  const [amount] = useState(nairaFromKobo(collection.fixed_amount_kobo));
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  function run(successText: string, steps: () => Promise<{ error?: string }>): void {
    setMessage(null);
    startTransition(async () => {
      const result = await steps();
      setMessage(result.error ? { tone: "danger", text: result.error } : { tone: "success", text: successText });
      if (!result.error) {
        setEditing(false);
        setConfirming(false);
        router.refresh();
      }
    });
  }

  const problems = recurrenceProblems(draft, today);
  const scheduleProblem =
    integerProblem(draft.intervalCount, QUANTITY_RANGES.recurrenceInterval, { required: true }) ??
    integerProblem(draft.dueAfterDays, QUANTITY_RANGES.recurrenceDueDays);

  // ── Draft: the whole schedule ──────────────────────────────────────────────
  if (isDraft) {
    return (
      <Card>
        <CardBody className="flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-text)]">How this repeats</h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              Set before you publish. After publishing, how often and when it starts are fixed; the due date, grace
              and end can still change for periods that have not started, and the amount with a second approver.
            </p>
          </div>
          {message && <Banner tone={message.tone}>{message.text}</Banner>}
          <RecurrenceEditor recurrence={draft} onChange={setDraft} amount={amount} />
          <Button
            variant="secondary"
            loading={isPending}
            disabled={Boolean(scheduleProblem) || problems.length > 0}
            onClick={() =>
              run("Schedule saved.", async () => {
                const schedule = await setCollectionRecurrenceAction(slug, collection.slug, {
                  collectionId: collection.id,
                  frequency: draft.frequency,
                  intervalCount: Number(draft.intervalCount),
                  ...(draft.startsOn ? { startsOn: draft.startsOn } : {}),
                  dueAfterDays: Number(draft.dueAfterDays) || 0,
                });
                if (schedule.error) return schedule;
                return updateRecurringPlanAction(slug, collection.slug, termsInput(collection.id, draft));
              })
            }
          >
            Save schedule
          </Button>
        </CardBody>
      </Card>
    );
  }

  // ── Published: show the plan, change future periods only ──────────────────
  const plan = recurrence ? planFrom(recurrence) : null;
  const lastOpenedEnd = cycles.reduce<string | null>((max, c) => (max === null || c.period_end > max ? c.period_end : max), null);
  const proposed = plan ? draftPlan({ ...draft, startsOn: plan.startsOn }, today) : null;
  const nextPeriod =
    proposed && planPeriods(proposed, cycles.length + 6).find((p) => lastOpenedEnd === null || p.start > lastOpenedEnd);
  const currentAmount: Kobo | null = collection.fixed_amount_kobo === null ? null : kobo(collection.fixed_amount_kobo);
  const graceDays = Number(draft.graceDays);
  const editProblem = problems[0] ?? (Number.isInteger(graceDays) ? null : "Grace is a whole number of days.");

  return (
    <Card>
      <CardBody className="flex flex-col gap-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--color-text)]">The plan</h2>
          <p className="text-xs text-[var(--color-text-muted)]">
            Periods open by themselves on their start date, and everyone in the audience is asked for that period.
          </p>
        </div>
        {message && <Banner tone={message.tone}>{message.text}</Banner>}

        {plan ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Amount per period</dt>
              <dd className="text-[var(--color-text)]">{currentAmount === null ? "—" : formatNaira(currentAmount)}</dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">How often</dt>
              <dd className="text-[var(--color-text)]">
                {describeFrequency(plan)}, from {formatPeriodDate(plan.startsOn)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Payment due</dt>
              <dd className="text-[var(--color-text)]">
                {describeDueDate(plan)}
                {plan.graceDays > 0 ? `, overdue after ${plan.graceDays} day${plan.graceDays === 1 ? "" : "s"} of grace` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[var(--color-text-muted)]">Runs</dt>
              <dd className="text-[var(--color-text)]">{describePlanEnd(plan)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-[var(--color-text-muted)]">No schedule was set before this collection was published.</p>
        )}

        {plan && currentAmount !== null && (
          <AmountChangePanel
            slug={slug}
            collection={collection}
            currentAmountKobo={currentAmount.toString()}
            canRequest={canChangeAmount && !isFinished}
          />
        )}

        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-[var(--color-text)]">Periods opened</p>
          {cycles.length === 0 ? (
            <p className="text-sm text-[var(--color-text-muted)]">None yet. The first opens on its start date.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm text-[var(--color-text-muted)]">
              {cycles.map((cycle) => (
                <li key={cycle.id} className="flex flex-wrap justify-between gap-2">
                  <span className="text-[var(--color-text)]">
                    {formatPeriodDate(cycle.period_start)} – {formatPeriodDate(cycle.period_end)}
                  </span>
                  <span>
                    due {formatPeriodDate(cycle.due_on)}
                    {cycle.closed_at ? " · closed" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!isFinished && plan && !editing && (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Change the plan for future periods
            </Button>
            <Button
              variant="ghost"
              loading={isPending}
              onClick={() =>
                run("The next period is open.", async () => {
                  const result = await openCollectionCycleAction(slug, collection.slug, collection.id);
                  return result.error ? { error: result.error } : {};
                })
              }
            >
              Open the next period early
            </Button>
          </div>
        )}

        {!isFinished && plan && editing && (
          <div className="flex flex-col gap-4 rounded-[var(--radius-md)] border border-[var(--color-border)] p-4">
            <p className="text-sm text-[var(--color-text-muted)]">
              How often and when the plan started cannot change. The due date, grace and end apply only to periods that
              have not opened yet.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <IntegerField
                label="Payment due (days after each period starts)"
                hint={proposed ? `Due ${describeDueDate(proposed)}.` : ""}
                range={QUANTITY_RANGES.recurrenceDueDays}
                value={draft.dueAfterDays}
                onValueChange={(value) => setDraft({ ...draft, dueAfterDays: value })}
              />
              <IntegerField
                label="Grace period (days)"
                hint="Days after the due date before an unpaid period is marked overdue."
                range={{ min: 0, max: 60 }}
                value={draft.graceDays}
                onValueChange={(value) => setDraft({ ...draft, graceDays: value })}
              />
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-[var(--color-text)]">How long does the plan run?</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="plan-end"
                  checked={draft.endMode === "none"}
                  onChange={() => setDraft({ ...draft, endMode: "none" })}
                />
                Until I stop it
              </label>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="plan-end"
                  checked={draft.endMode === "count"}
                  onChange={() => setDraft({ ...draft, endMode: "count" })}
                />
                A set number of payments
              </label>
              {draft.endMode === "count" && (
                <IntegerField
                  label="Number of payments in total"
                  hint={`${cycles.length} already opened.`}
                  range={{ min: 1, max: 520 }}
                  required
                  value={draft.periodCount}
                  onValueChange={(value) => setDraft({ ...draft, periodCount: value })}
                />
              )}
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="plan-end"
                  checked={draft.endMode === "date"}
                  onChange={() => setDraft({ ...draft, endMode: "date" })}
                />
                Until a date
              </label>
              {draft.endMode === "date" && (
                <input
                  type="date"
                  aria-label="Ends on"
                  className="w-full rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm sm:w-56"
                  value={draft.endsOn}
                  min={lastOpenedEnd ?? plan.startsOn}
                  onChange={(event) => setDraft({ ...draft, endsOn: event.target.value })}
                />
              )}
            </fieldset>
            {editProblem && (
              <p role="alert" className="text-sm text-[var(--color-danger-text)]">
                {editProblem}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={Boolean(editProblem)} onClick={() => setConfirming(true)}>
                Review change
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  setDraft(draftFrom(recurrence));
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}

        <Dialog
          open={confirming}
          onClose={() => setConfirming(false)}
          title="Change the plan for future periods?"
          description="Nothing already opened or paid changes."
        >
          <div className="flex flex-col gap-3 text-sm text-[var(--color-text)]">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>
                {nextPeriod
                  ? `The change starts with ${nextPeriod.label}, which opens on ${formatPeriodDate(nextPeriod.start)}.`
                  : "No further period is left in the plan after this change."}
              </li>
              {cycles.length > 0 && (
                <li>
                  The {cycles.length} period{cycles.length === 1 ? "" : "s"} already opened keep{cycles.length === 1 ? "s" : ""}{" "}
                  {cycles.length === 1 ? "its" : "their"} amount, due date and grace. Members&apos; balances for them do
                  not change.
                </li>
              )}
              <li>The amount per period does not change here; that needs a second approver (above).</li>
              {proposed && <li>Payment due {describeDueDate(proposed)}.</li>}
              {proposed && <li>{describePlanEnd(proposed)}.</li>}
            </ul>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Go back
              </Button>
              <Button
                loading={isPending}
                onClick={() =>
                  run("Plan updated. It applies from the next period.", () =>
                    updateRecurringPlanAction(slug, collection.slug, termsInput(collection.id, draft)),
                  )
                }
              >
                Confirm change
              </Button>
            </div>
          </div>
        </Dialog>
      </CardBody>
    </Card>
  );
}
