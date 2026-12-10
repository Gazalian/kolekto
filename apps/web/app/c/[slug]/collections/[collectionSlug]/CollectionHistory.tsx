import type { AuditLog } from "@kolekto/db";
import { formatDistanceToNow } from "../../../../../lib/format.ts";
import { historyActor, historyLabel } from "./collection-history.ts";
import { watDateTime } from "./contributor-register.ts";

/** How many entries the page loads (page.tsx). Said on screen when the list is that long. */
export const HISTORY_LIMIT = 50;

/**
 * What has happened to the collection itself: created, published, paused,
 * options or amounts changed, reminders sent. Newest first, as a timeline.
 */
export function CollectionHistory({ entries }: { entries: AuditLog[] }) {
  if (entries.length === 0) {
    return <p className="py-4 text-sm text-[var(--color-text-muted)]">Nothing has happened to this collection yet.</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col" aria-label="Collection history, newest first">
        {entries.map((entry, index) => (
          <li key={entry.id} className="relative flex gap-3 pb-4 last:pb-0">
            {/* The timeline rail: a dot per entry and a line to the next. */}
            <span aria-hidden="true" className="relative flex w-3 shrink-0 justify-center">
              <span className="mt-1.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--color-primary)] bg-[var(--color-surface)]" />
              {index < entries.length - 1 && (
                <span className="absolute top-5 bottom-[-0.25rem] w-px bg-[var(--color-border)]" />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-sm font-medium text-[var(--color-text)]">{historyLabel(entry.action)}</p>
                <p className="text-xs text-[var(--color-text-muted)]">by {historyActor(entry)}</p>
                {entry.reason && <p className="text-xs text-[var(--color-text-muted)]">“{entry.reason}”</p>}
              </div>
              <time
                dateTime={entry.created_at}
                title={watDateTime(entry.created_at)}
                className="shrink-0 text-xs text-[var(--color-text-faint)]"
              >
                {formatDistanceToNow(entry.created_at)}
                <span className="sr-only"> ({watDateTime(entry.created_at)})</span>
              </time>
            </div>
          </li>
        ))}
      </ol>
      {entries.length >= HISTORY_LIMIT && (
        <p className="text-xs text-[var(--color-text-muted)]">Showing the latest {HISTORY_LIMIT} changes.</p>
      )}
    </div>
  );
}
