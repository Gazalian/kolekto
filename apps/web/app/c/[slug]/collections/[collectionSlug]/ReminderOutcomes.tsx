"use client";

import { Banner } from "@kolekto/ui";
import { useEffect, useState } from "react";

import { formatDistanceToNow } from "../../../../../lib/format.ts";
import { reminderBatchTone, summariseReminderBatch } from "../../../../../lib/reminder-delivery.ts";
import { loadReminderBatchesAction } from "./money-actions.ts";

type Batch = NonNullable<Awaited<ReturnType<typeof loadReminderBatchesAction>>["batches"]>[number];

/**
 * What actually happened to the latest reminders (20261204100100): sent,
 * waiting on a sending limit, in the Kolekto inbox only, not sent (and why),
 * failed. Shown under both reminder screens so "queued" is never mistaken for
 * "sent". Reloads whenever `refreshKey` changes (after a send).
 */
export function ReminderOutcomes({
  slug,
  collectionSlug,
  refreshKey,
  periodLabel,
}: {
  slug: string;
  collectionSlug: string;
  refreshKey: number;
  /** Recurring: names a batch's period from its cycle key. */
  periodLabel?: (cycleKey: string) => string | null;
}) {
  const [batches, setBatches] = useState<Batch[] | null>(null);

  useEffect(() => {
    let live = true;
    void loadReminderBatchesAction(slug, collectionSlug).then((result) => {
      if (live) setBatches(result.batches ?? []);
    });
    return () => {
      live = false;
    };
  }, [slug, collectionSlug, refreshKey]);

  if (!batches || batches.length === 0) return null;
  const emailAvailable = batches[0]!.emailAvailable;

  return (
    <section aria-labelledby="reminder-outcomes" className="flex flex-col gap-2">
      <h3 id="reminder-outcomes" className="text-sm font-semibold text-[var(--color-text)]">
        Recent reminders
      </h3>
      {!emailAvailable && (
        <Banner tone="warning">
          Reminder emails are not going out right now (email sending is paused or limited). Members with a Kolekto account
          still get the reminder in their inbox; the emails stay queued until sending resumes.
        </Banner>
      )}
      <ul className="flex flex-col gap-1.5">
        {batches.map((b) => {
          const period = b.cycleKey && periodLabel ? periodLabel(b.cycleKey) : null;
          const tone = reminderBatchTone(b);
          return (
            <li key={b.batchId} className="text-xs text-[var(--color-text-muted)]">
              <span className="font-medium text-[var(--color-text)]">
                {formatDistanceToNow(b.createdAt)}
                {period ? ` · ${period}` : ""}
              </span>{" "}
              <span
                className={
                  tone === "danger"
                    ? "text-[var(--color-danger-text)]"
                    : tone === "warning"
                      ? "text-[var(--color-warning-text)]"
                      : undefined
                }
              >
                {summariseReminderBatch(b)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
