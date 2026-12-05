/**
 * collection-opening.ts — opens scheduled collections on their opening date
 * (20261130100000, D-29).
 *
 * A collection published with an opening date still ahead is 'scheduled'.
 * Before this job nothing ever moved it on: payment start requires 'active',
 * so a scheduled collection never took a contribution. Every minute the
 * worker asks the database to open what is due:
 * app.open_due_scheduled_collections(limit) moves each scheduled collection
 * whose Lagos opening date has arrived to 'active' and writes the same audit
 * action a host's manual transition writes ('collection.activate', actor
 * system).
 *
 * Every rule lives in the database: the Lagos calendar day, the row locks
 * (FOR UPDATE SKIP LOCKED) and the re-check under the lock. Running it twice,
 * or on two workers at once, opens each collection once. This module only
 * decides whether it may run, calls the function and logs a count.
 *
 * Never fatal, and off unless the function exists and this role may execute
 * it — the same arrangement as settlement-release.ts. The function refuses
 * any session that switched to a client role. Logs carry counts only.
 */

import type postgres from "postgres";

export const COLLECTION_OPENING_INTERVAL_MS = 60_000;
/** Collections opened per call. The next tick picks up the rest. */
export const COLLECTION_OPENING_BATCH = 200;

export type CollectionOpeningDecision = { enabled: true } | { enabled: false; reason: string };

/** Whether this connection may run the opening job. */
export async function collectionOpeningAllowed(sql: postgres.Sql<Record<string, never>>): Promise<CollectionOpeningDecision> {
  const [row] = await sql<{ ok: boolean | null }[]>`
    select coalesce(has_function_privilege(to_regprocedure('app.open_due_scheduled_collections(integer)'), 'execute'), false) as ok
  `;
  return row?.ok === true
    ? { enabled: true }
    : { enabled: false, reason: "open_due_scheduled_collections_missing_or_not_executable" };
}

/** Open what is due. Returns how many collections opened. */
export async function openDueScheduledCollections(
  sql: postgres.Sql<Record<string, never>> | postgres.TransactionSql<Record<string, never>>,
  limit: number = COLLECTION_OPENING_BATCH,
): Promise<number> {
  const [row] = await sql<{ opened: number }[]>`
    select app.open_due_scheduled_collections(${limit}::integer) as opened
  `;
  return Number(row?.opened ?? 0);
}

/** Pure: a log line when something opened; null when there is nothing to say. */
export function collectionOpeningLogLine(opened: number): { msg: "collection_opening"; opened: number } | null {
  return Number.isInteger(opened) && opened > 0 ? { msg: "collection_opening", opened } : null;
}

// ── Recurring periods (20261202100000) ──────────────────────────────────────
//
// The same tick opens each recurring period on its Lagos start date:
// app.open_due_collection_cycles(limit) opens the next period of every active
// recurring collection whose start has arrived and asks that period's
// audience to pay (obligations), under the collection row lock, SKIP LOCKED.
// Detected separately so a database without the function, or a role without
// the grant, keeps opening scheduled collections.

/** Whether this connection may open recurring periods. */
export async function periodOpeningAllowed(sql: postgres.Sql<Record<string, never>>): Promise<CollectionOpeningDecision> {
  const [row] = await sql<{ ok: boolean | null }[]>`
    select coalesce(has_function_privilege(to_regprocedure('app.open_due_collection_cycles(integer)'), 'execute'), false) as ok
  `;
  return row?.ok === true ? { enabled: true } : { enabled: false, reason: "open_due_collection_cycles_missing_or_not_executable" };
}

/** Open the recurring periods that have started. Returns how many periods opened. */
export async function openDueCollectionPeriods(
  sql: postgres.Sql<Record<string, never>> | postgres.TransactionSql<Record<string, never>>,
  limit: number = COLLECTION_OPENING_BATCH,
): Promise<number> {
  const [row] = await sql<{ opened: number }[]>`
    select app.open_due_collection_cycles(${limit}::integer) as opened
  `;
  return Number(row?.opened ?? 0);
}

/** Pure: a log line when periods opened; null when there is nothing to say. Counts only. */
export function periodOpeningLogLine(opened: number): { msg: "collection_period_opening"; opened: number } | null {
  return Number.isInteger(opened) && opened > 0 ? { msg: "collection_period_opening", opened } : null;
}
