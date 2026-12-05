"use client";

import {
  addDays,
  describeDueDate,
  describeFrequency,
  describePlanEnd,
  formatNaira,
  formatPeriodDate,
  fromNaira,
  isIsoDate,
  lagosCalendarDate,
  planPeriods,
  shortestPeriodDays,
  type RecurrencePlan,
} from "@kolekto/domain";
import { SelectField, TextField } from "@kolekto/ui";
import type { RecurrenceFrequency } from "@kolekto/validation";
import { useState } from "react";
import { IntegerField } from "./IntegerField.tsx";
import { QUANTITY_RANGES } from "./numeric-input.ts";

/**
 * How a recurring plan repeats (§32, 20261202100000).
 *
 * A recurring collection produces periods, and a member owes once per period.
 * Each period opens on its start date on its own (a worker job), and opening
 * it asks that period's audience for the amount — a member who joins later is
 * only asked for periods that open after they join. Nothing is charged
 * automatically: members pay through their link.
 *
 * Due date: stored as days after a period starts (`dueAfterDays`), shown here
 * as the first period's due date, which is what an organiser thinks in.
 */
export type RecurrenceEndMode = "none" | "count" | "date";

export interface RecurrenceDraft {
  frequency: RecurrenceFrequency;
  intervalCount: string;
  startsOn: string;
  dueAfterDays: string;
  /** Days after the due date before an unpaid period counts as overdue. */
  graceDays: string;
  endMode: RecurrenceEndMode;
  endsOn: string;
  periodCount: string;
}

export function emptyRecurrence(): RecurrenceDraft {
  return {
    frequency: "monthly",
    intervalCount: "1",
    startsOn: "",
    dueAfterDays: "0",
    graceDays: "0",
    endMode: "none",
    endsOn: "",
    periodCount: "",
  };
}

const PRESETS: readonly { id: string; label: string; frequency: RecurrenceFrequency; intervalCount: number }[] = [
  { id: "w1", label: "Every week", frequency: "weekly", intervalCount: 1 },
  { id: "w2", label: "Every 2 weeks", frequency: "weekly", intervalCount: 2 },
  { id: "m1", label: "Every month", frequency: "monthly", intervalCount: 1 },
  { id: "m2", label: "Every 2 months", frequency: "monthly", intervalCount: 2 },
  { id: "q1", label: "Every 3 months (quarterly)", frequency: "quarterly", intervalCount: 1 },
  { id: "m6", label: "Every 6 months", frequency: "monthly", intervalCount: 6 },
  { id: "y1", label: "Every year", frequency: "yearly", intervalCount: 1 },
];

const UNIT_LABEL: Record<RecurrenceFrequency, string> = {
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
};

function presetOf(recurrence: RecurrenceDraft): string | null {
  const every = Number(recurrence.intervalCount) || 1;
  return PRESETS.find((p) => p.frequency === recurrence.frequency && p.intervalCount === every)?.id ?? null;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function wholeOr(value: string, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

/** The plan the draft describes, for the live summary — null while it is not yet complete enough to describe. */
export function draftPlan(recurrence: RecurrenceDraft, today: string): RecurrencePlan | null {
  const startsOn = recurrence.startsOn && isIsoDate(recurrence.startsOn) ? recurrence.startsOn : today;
  const intervalCount = wholeOr(recurrence.intervalCount, 0);
  if (intervalCount < 1 || intervalCount > 12) return null;
  const periodCount = recurrence.endMode === "count" ? wholeOr(recurrence.periodCount, 0) : 0;
  return {
    frequency: recurrence.frequency,
    intervalCount,
    startsOn,
    dueAfterDays: wholeOr(recurrence.dueAfterDays, 0),
    graceDays: wholeOr(recurrence.graceDays, 0),
    endsOn: recurrence.endMode === "date" && isIsoDate(recurrence.endsOn) ? recurrence.endsOn : null,
    periodCount: periodCount >= 1 ? periodCount : null,
  };
}

/** Problems the database would refuse, said before saving. Empty when the plan's terms are sound. */
export function recurrenceProblems(recurrence: RecurrenceDraft, today: string): string[] {
  const problems: string[] = [];
  const plan = draftPlan(recurrence, today);
  if (!plan) return problems;
  if (plan.dueAfterDays >= shortestPeriodDays(plan)) {
    problems.push("The first payment has to be due before the next period starts.");
  }
  const grace = Number(recurrence.graceDays);
  if (!Number.isInteger(grace) || grace < 0 || grace > 60) problems.push("Grace is a whole number of days, at most 60.");
  if (recurrence.endMode === "count") {
    const count = Number(recurrence.periodCount);
    if (!Number.isInteger(count) || count < 1 || count > 520) problems.push("Enter how many payments, between 1 and 520.");
  }
  if (recurrence.endMode === "date") {
    if (!isIsoDate(recurrence.endsOn)) problems.push("Choose the date the plan ends.");
    else if (recurrence.endsOn < plan.startsOn) problems.push("The plan cannot end before its first period starts.");
  }
  return problems;
}

function amountText(amount: string | undefined): string | null {
  if (!amount) return null;
  try {
    const kobo = fromNaira(amount);
    return kobo > 0n ? formatNaira(kobo, { decimals: false }) : null;
  } catch {
    return null;
  }
}

export function RecurrenceEditor({
  recurrence,
  onChange,
  amount,
  disabled = false,
}: {
  recurrence: RecurrenceDraft;
  onChange: (recurrence: RecurrenceDraft) => void;
  /** The amount per period as typed (naira text), for the summary. */
  amount?: string;
  disabled?: boolean;
}) {
  const today = lagosCalendarDate(new Date());
  const [custom, setCustom] = useState(() => presetOf(recurrence) === null);
  const plan = draftPlan(recurrence, today);
  const start = plan?.startsOn ?? today;
  const dueOn = addDays(start, wholeOr(recurrence.dueAfterDays, 0));
  const problems = recurrenceProblems(recurrence, today);
  const preview = plan ? planPeriods(plan, 3) : [];
  // A start in the past opens every period up to today as soon as the plan is published,
  // and everyone is asked for each of them at once — some may already be overdue.
  const alreadyStarted = plan && plan.startsOn < today ? planPeriods(plan, 60).filter((p) => p.start <= today) : [];
  const money = amountText(amount);

  const set = (patch: Partial<RecurrenceDraft>) => onChange({ ...recurrence, ...patch });

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="How often do members pay?"
          value={custom ? "custom" : (presetOf(recurrence) ?? "custom")}
          disabled={disabled}
          onChange={(event) => {
            const preset = PRESETS.find((p) => p.id === event.target.value);
            if (!preset) {
              setCustom(true);
              return;
            }
            setCustom(false);
            set({ frequency: preset.frequency, intervalCount: String(preset.intervalCount) });
          }}
        >
          {PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          <option value="custom">Custom…</option>
        </SelectField>
        <TextField
          label="First period starts"
          type="date"
          hint="Leave empty to start today."
          value={recurrence.startsOn}
          disabled={disabled}
          onChange={(event) => set({ startsOn: event.target.value })}
        />
      </div>

      {custom && (
        <div className="grid gap-4 sm:grid-cols-2">
          <IntegerField
            label="Every"
            range={QUANTITY_RANGES.recurrenceInterval}
            required
            value={recurrence.intervalCount}
            disabled={disabled}
            onValueChange={(value) => set({ intervalCount: value })}
          />
          <SelectField
            label="Unit"
            value={recurrence.frequency}
            disabled={disabled}
            onChange={(event) => set({ frequency: event.target.value as RecurrenceFrequency })}
          >
            {(Object.keys(UNIT_LABEL) as RecurrenceFrequency[]).map((f) => (
              <option key={f} value={f}>
                {UNIT_LABEL[f]}
                {(Number(recurrence.intervalCount) || 1) === 1 ? "" : "s"}
              </option>
            ))}
          </SelectField>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="First payment due on"
          type="date"
          min={start}
          hint={plan ? `Then due ${describeDueDate(plan)}.` : "When the first period's payment is due."}
          value={dueOn}
          disabled={disabled}
          onChange={(event) => {
            const value = event.target.value;
            if (!isIsoDate(value)) return;
            const days = Math.max(0, daysBetween(start, value));
            set({ dueAfterDays: String(days), startsOn: recurrence.startsOn || start });
          }}
        />
        <IntegerField
          label="Grace period (days)"
          hint="Days after the due date before an unpaid period is marked overdue."
          range={{ min: 0, max: 60 }}
          value={recurrence.graceDays}
          disabled={disabled}
          onValueChange={(value) => set({ graceDays: value })}
        />
      </div>

      <fieldset className="flex flex-col gap-2" disabled={disabled}>
        <legend className="mb-1 text-sm font-medium text-[var(--color-text)]">How long does the plan run?</legend>
        {(
          [
            ["none", "Until I stop it", "Keeps going until you close the collection."],
            ["count", "A set number of payments", "For example 12 monthly payments."],
            ["date", "Until a date", "The last period is the one that starts on or before this date."],
          ] as const
        ).map(([mode, title, help]) => (
          // The field a mode asks for sits beside its radio's label, not inside it: a label
          // wrapping another labelled control gave the radio that field's name as well.
          <div
            key={mode}
            className={
              recurrence.endMode === mode
                ? "flex flex-col gap-2 rounded-[var(--radius-md)] border-2 border-[var(--color-primary)] p-3"
                : "flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] p-3 hover:border-[var(--color-border-strong)]"
            }
          >
            <label className="flex cursor-pointer gap-3">
              <input
                type="radio"
                name="recurrence-end"
                className="mt-0.5 h-4 w-4"
                checked={recurrence.endMode === mode}
                onChange={() => set({ endMode: mode })}
              />
              <span className="flex flex-col">
                <span className="text-sm font-medium text-[var(--color-text)]">{title}</span>
                <span className="text-xs text-[var(--color-text-muted)]">{help}</span>
              </span>
            </label>
            <span className="flex flex-col gap-2 pl-7 empty:hidden">
              {mode === "count" && recurrence.endMode === "count" && (
                <IntegerField
                  label="Number of payments"
                  range={{ min: 1, max: 520 }}
                  required
                  value={recurrence.periodCount}
                  onValueChange={(value) => set({ periodCount: value })}
                />
              )}
              {mode === "date" && recurrence.endMode === "date" && (
                <TextField
                  label="Ends on"
                  type="date"
                  min={start}
                  value={recurrence.endsOn}
                  onChange={(event) => set({ endsOn: event.target.value })}
                />
              )}
            </span>
          </div>
        ))}
      </fieldset>

      {problems.length > 0 ? (
        <ul role="alert" className="flex flex-col gap-1 text-sm text-[var(--color-danger-text)]">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : (
        plan && (
          <div
            aria-live="polite"
            className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface-sunken)] p-4 text-sm"
          >
            <p className="font-medium text-[var(--color-text)]">
              Members pay {money ?? "the amount"} {describeFrequency(plan)}, due {describeDueDate(plan)}
              {plan.graceDays > 0
                ? `, and are marked overdue ${plan.graceDays} day${plan.graceDays === 1 ? "" : "s"} after that`
                : ""}
              .
            </p>
            <p className="text-[var(--color-text-muted)]">{describePlanEnd(plan)}.</p>
            {preview.length > 0 && (
              <ul className="flex flex-col gap-1 text-[var(--color-text-muted)]">
                {preview.map((p) => (
                  <li key={p.key} className="flex justify-between gap-3">
                    <span className="text-[var(--color-text)]">{p.label}</span>
                    <span>due {formatPeriodDate(p.dueOn)}</span>
                  </li>
                ))}
              </ul>
            )}
            {alreadyStarted.length > 1 && (
              <p className="font-medium text-[var(--color-warning-text)]">
                This plan starts in the past. When you publish, {alreadyStarted.length} periods open at once (
                {alreadyStarted[0]!.label} to {alreadyStarted[alreadyStarted.length - 1]!.label}) and everyone included
                is asked for each of them
                {alreadyStarted.some((p) => p.overdueAfter < today) ? ", some already overdue" : ""}.
              </p>
            )}
          </div>
        )
      )}

      <p className="text-xs text-[var(--color-text-muted)]">
        Each period opens by itself on its start date, and everyone in the audience is asked for that period&apos;s
        payment. Members who join later are only asked for periods that start after they join. Nothing is charged
        automatically — members pay through their link.
      </p>
    </div>
  );
}
