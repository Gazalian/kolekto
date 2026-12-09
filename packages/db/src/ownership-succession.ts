/**
 * Ownership succession (20261212100000).
 *
 * The last owner of a community nominates a successor; the successor accepts
 * or declines; on acceptance the database moves ownership in one
 * transaction. Every rule — who may nominate, who is eligible, re-checking
 * everything at acceptance, one pending hand-over per community — is the
 * database's. These are thin, typed callers.
 */

import type { TransactionSql } from "postgres";
import { type CallerContext, runWrite, withCallerContext } from "./client.ts";

function call<T>(caller: CallerContext, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return runWrite(() => withCallerContext(caller, fn));
}

export interface OwnershipSuccessorCandidate {
  userId: string;
  fullName: string;
  /** Their officer title, else role name. */
  office: string | null;
  officerSince: string;
}

/** Owner only: verified current officials who may be nominated. Never contact details. */
export async function listOwnershipSuccessorCandidates(
  caller: CallerContext,
  communityId: string,
): Promise<OwnershipSuccessorCandidate[]> {
  const rows = await call(caller, (tx) =>
    tx<{ user_id: string; full_name: string; office: string | null; officer_since: Date }[]>`
      select * from app.ownership_successor_candidates(${communityId})
    `,
  );
  return rows.map((r) => ({
    userId: r.user_id,
    fullName: r.full_name,
    office: r.office,
    officerSince: r.officer_since.toISOString(),
  }));
}

export interface PendingOwnershipSuccession {
  successionId: string;
  outgoingUserId: string;
  outgoingName: string;
  successorUserId: string;
  successorName: string;
  requestedAt: string;
  /** 20261212100100: the offer lapses 14 days after it was made. */
  expiresAt: string;
  viewerIsSuccessor: boolean;
  viewerCanCancel: boolean;
}

/** The pending hand-over, for the community's owners and the nominated successor; null otherwise. */
export async function getPendingOwnershipSuccession(
  caller: CallerContext,
  communityId: string,
): Promise<PendingOwnershipSuccession | null> {
  const [row] = await call(caller, (tx) =>
    tx<{
      succession_id: string;
      outgoing_user_id: string;
      outgoing_name: string;
      successor_user_id: string;
      successor_name: string;
      requested_at: Date;
      expires_at: Date;
      viewer_is_successor: boolean;
      viewer_can_cancel: boolean;
    }[]>`select * from app.ownership_succession_status(${communityId})`,
  );
  return row
    ? {
        successionId: row.succession_id,
        outgoingUserId: row.outgoing_user_id,
        outgoingName: row.outgoing_name,
        successorUserId: row.successor_user_id,
        successorName: row.successor_name,
        requestedAt: row.requested_at.toISOString(),
        expiresAt: row.expires_at.toISOString(),
        viewerIsSuccessor: row.viewer_is_successor,
        viewerCanCancel: row.viewer_can_cancel,
      }
    : null;
}

/** The last owner nominates a successor. Returns the hand-over id (the pending one, if this exact nomination exists). */
export async function nominateOwnershipSuccessor(
  caller: CallerContext,
  input: { communityId: string; successorUserId: string },
): Promise<string> {
  const [row] = await call(caller, (tx) =>
    tx<{ id: string }[]>`select app.nominate_ownership_successor(${input.communityId}, ${input.successorUserId}) as id`,
  );
  return row!.id;
}

/** The nominated successor accepts or declines. */
export async function respondOwnershipSuccession(
  caller: CallerContext,
  input: { successionId: string; accept: boolean },
): Promise<"accepted" | "declined"> {
  const [row] = await call(caller, (tx) =>
    tx<{ outcome: "accepted" | "declined" }[]>`select app.respond_ownership_succession(${input.successionId}, ${input.accept}) as outcome`,
  );
  return row!.outcome;
}

/** A current owner withdraws a pending hand-over. */
export async function cancelOwnershipSuccession(caller: CallerContext, successionId: string): Promise<void> {
  await call(caller, (tx) => tx`select app.cancel_ownership_succession(${successionId})`);
}
