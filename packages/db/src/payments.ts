/**
 * payments.ts — typed callers for the payment functions in
 * 20261111100100_payment_functions.sql.
 *
 * The functions are SECURITY DEFINER with EXECUTE revoked from public/anon/
 * authenticated, and refuse to run unless the session role is the
 * connection's own (`app.assert_payment_operator_session()`). So every caller
 * takes a `PaymentDb`: something that runs one call in a transaction on a
 * server-side connection with no role switch.
 *
 *   · web      `ownerPaymentDb` — the shared owner pool (`withOwnerConnection`)
 *   · worker   its own connection: `(fn) => sql.begin(fn)`
 *   · tests    a savepoint inside a rolled-back transaction
 *
 * bigint values are passed as strings with an explicit `::bigint` cast: the
 * driver's tagged-template type does not accept a JS bigint.
 *
 * jsonb values go in as `${JSON.stringify(x)}::text::jsonb`. A bare `::jsonb`
 * cast makes the driver serialise the already-serialised string again, and
 * Postgres stores a JSON string instead of the object or array.
 */

import type { TransactionSql } from "postgres";
import { DatabaseError, runWrite, withOwnerConnection } from "./client.ts";

export { DatabaseError };

/** Runs `fn` in its own transaction (or savepoint) on a connection with no role switch. */
export type PaymentDb = <T>(fn: (tx: TransactionSql) => Promise<T>) => Promise<T>;

export const ownerPaymentDb: PaymentDb = (fn) => withOwnerConnection(fn);

function call<T>(db: PaymentDb, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return runWrite(() => db(fn));
}

export type PaymentAttemptStatus =
  | "created"
  | "initialized"
  | "failed"
  | "expired"
  | "captured"
  | "needs_review"
  | "completed";

// ── Create attempt ──────────────────────────────────────────────────────────

export interface CreatePaymentAttemptInput {
  collectionId: string;
  checkoutIdempotencyKey: string;
  reference: string;
  provider: string;
  memberId: string | null;
  contributorName: string;
  contributorEmail: string;
  contributorPhone: string;
  answers: Record<string, unknown>;
  attendeeNames: string[];
  /** Tier and item collections only; null for every other amount model. */
  lines: unknown[] | null;
  openAmountKobo: bigint | null;
  contributionKobo: bigint;
  platformFeeKobo: bigint;
  gatewayFeeKobo: bigint;
  vatKobo: bigint;
  totalFeesKobo: bigint;
  totalPayableKobo: bigint;
  netKobo: bigint;
  providerCostEstimateKobo: bigint;
  feeBearer: string;
  feeScheduleVersion: string;
  /**
   * M10: the raw membership-pass token, read by the server from the signed
   * httpOnly pass cookie. Required (non-null) on managed collections, where the
   * database re-resolves it and requires it to name `memberId`; null on open
   * collections. Never logged, never returned.
   */
  accessToken: string | null;
  /**
   * Recurring collections (20261202100000): the member's own open period this
   * pays, which they chose. Null pays the newest open period. The database
   * re-checks that the period is open and is this member's to pay.
   */
  cycleKey?: string | null;
}

export interface CreatePaymentAttemptResult {
  attempt_id: string;
  reference: string;
  status: PaymentAttemptStatus;
  amount_kobo: string;
  provider_access_code: string | null;
  reused: boolean;
}

export async function createPaymentAttempt(
  db: PaymentDb,
  input: CreatePaymentAttemptInput,
): Promise<CreatePaymentAttemptResult> {
  const openAmount = input.openAmountKobo !== null ? input.openAmountKobo.toString() : null;
  const lines = input.lines !== null ? JSON.stringify(input.lines) : null;
  const rows = await call(db, (tx) =>
    tx<CreatePaymentAttemptResult[]>`
      select * from app.create_payment_attempt(
        ${input.collectionId},
        ${input.checkoutIdempotencyKey},
        ${input.reference},
        ${input.provider},
        ${input.memberId},
        ${input.contributorName},
        ${input.contributorEmail},
        ${input.contributorPhone},
        ${JSON.stringify(input.answers)}::text::jsonb,
        ${input.attendeeNames}::text[],
        ${lines}::text::jsonb,
        ${openAmount}::bigint,
        ${input.contributionKobo.toString()}::bigint,
        ${input.platformFeeKobo.toString()}::bigint,
        ${input.gatewayFeeKobo.toString()}::bigint,
        ${input.vatKobo.toString()}::bigint,
        ${input.totalFeesKobo.toString()}::bigint,
        ${input.totalPayableKobo.toString()}::bigint,
        ${input.netKobo.toString()}::bigint,
        ${input.providerCostEstimateKobo.toString()}::bigint,
        ${input.feeBearer}::fee_mode,
        ${input.feeScheduleVersion},
        ${input.accessToken}::text,
        ${input.cycleKey ?? null}::text
      )
    ` as Promise<CreatePaymentAttemptResult[]>,
  );
  return rows[0]!;
}

// ── Public display choice (20261201100000) ──────────────────────────────────

/**
 * Records whether the giver behind this attempt is named in a fundraiser's
 * public activity. The database refuses `anonymous = true` where the
 * collection does not allow it (ANONYMITY_NOT_ALLOWED) and freezes the choice
 * once the contribution exists. Returns the choice now recorded.
 */
export async function setContributionDisplayChoice(
  db: PaymentDb,
  reference: string,
  anonymous: boolean,
): Promise<boolean> {
  const rows = await call(db, (tx) =>
    tx<{ anonymous: boolean }[]>`
      select app.set_contribution_display_choice(${reference}, ${anonymous}) as anonymous
    ` as Promise<{ anonymous: boolean }[]>,
  );
  return rows[0]!.anonymous;
}

// ── Small transitions ───────────────────────────────────────────────────────

export async function markPaymentAttemptInitialized(
  db: PaymentDb,
  attemptId: string,
  accessCode: string | null,
): Promise<PaymentAttemptStatus> {
  const rows = await call(db, (tx) =>
    tx<{ s: PaymentAttemptStatus }[]>`
      select app.mark_payment_attempt_initialized(${attemptId}, ${accessCode}) as s
    ` as Promise<{ s: PaymentAttemptStatus }[]>,
  );
  return rows[0]!.s;
}

export async function markPaymentAttemptFailed(
  db: PaymentDb,
  attemptId: string,
  failureCode: string,
): Promise<PaymentAttemptStatus> {
  const rows = await call(db, (tx) =>
    tx<{ s: PaymentAttemptStatus }[]>`
      select app.mark_payment_attempt_failed(${attemptId}, ${failureCode}) as s
    ` as Promise<{ s: PaymentAttemptStatus }[]>,
  );
  return rows[0]!.s;
}

export async function expirePaymentAttempt(
  db: PaymentDb,
  attemptId: string,
): Promise<PaymentAttemptStatus> {
  const rows = await call(db, (tx) =>
    tx<{ s: PaymentAttemptStatus }[]>`
      select app.expire_payment_attempt(${attemptId}) as s
    ` as Promise<{ s: PaymentAttemptStatus }[]>,
  );
  return rows[0]!.s;
}

// ── Record provider transaction (T1) ────────────────────────────────────────

export interface RecordProviderTransactionInput {
  reference: string;
  provider: string;
  providerTransactionId: string;
  providerReference: string;
  statusMapped: string;
  statusRaw: string;
  amountKobo: bigint;
  currency: string;
  providerFeeKobo: bigint | null;
  paidAt: Date | null;
  channel: string | null;
  authorizationHash: string | null;
  payload: unknown;
}

export interface RecordProviderTransactionResult {
  attempt_id: string;
  status: PaymentAttemptStatus;
  review_reason: string | null;
}

export async function recordProviderTransaction(
  db: PaymentDb,
  input: RecordProviderTransactionInput,
): Promise<RecordProviderTransactionResult> {
  const providerFee = input.providerFeeKobo !== null ? input.providerFeeKobo.toString() : null;
  const rows = await call(db, (tx) =>
    tx<RecordProviderTransactionResult[]>`
      select * from app.record_provider_transaction(
        ${input.reference},
        ${input.provider},
        ${input.providerTransactionId},
        ${input.providerReference},
        ${input.statusMapped},
        ${input.statusRaw},
        ${input.amountKobo.toString()}::bigint,
        ${input.currency},
        ${providerFee}::bigint,
        ${input.paidAt},
        ${input.channel},
        ${input.authorizationHash},
        ${JSON.stringify(input.payload)}::text::jsonb
      )
    ` as Promise<RecordProviderTransactionResult[]>,
  );
  return rows[0]!;
}

// ── Complete capture (T2) ───────────────────────────────────────────────────

export interface CompleteCaptureResult {
  contribution_id: string | null;
  status: PaymentAttemptStatus;
  review_reason: string | null;
}

export async function completePaymentCapture(
  db: PaymentDb,
  attemptId: string,
): Promise<CompleteCaptureResult> {
  const rows = await call(db, (tx) =>
    tx<CompleteCaptureResult[]>`
      select * from app.complete_payment_capture(${attemptId})
    ` as Promise<CompleteCaptureResult[]>,
  );
  return rows[0]!;
}

// ── Sweep read ──────────────────────────────────────────────────────────────

export interface DuePaymentAttempt {
  attempt_id: string;
  reference: string;
  status: PaymentAttemptStatus;
  /** Past `hold_expires_at` (30 min): an unanswered or abandoned checkout may now be closed. */
  past_hold: boolean;
  /** Past `check_until` (24 h): a still-pending payment may now be released. */
  past_check_window: boolean;
}

/**
 * Claims the attempts the sweep should look at now (20261204100000):
 * unresolved ones whose stock hold has ended, and captured ones whose T2 has
 * not completed. Each claimed attempt is locked SKIP LOCKED and pushed out by
 * a bounded backoff before this returns, so two sweeps never take the same
 * attempt and a slow provider cannot cause a tight retry loop.
 */
export async function claimPaymentAttemptsForReconciliation(
  db: PaymentDb,
  provider: string,
  limit: number,
): Promise<DuePaymentAttempt[]> {
  const rows = await call(db, (tx) =>
    tx<DuePaymentAttempt[]>`
      select attempt_id, reference, status, past_hold, past_check_window
      from app.claim_payment_attempts_for_reconciliation(${provider}, ${limit}::integer)
    ` as Promise<DuePaymentAttempt[]>,
  );
  return [...rows];
}

export interface LiveMemberPaymentAttempt extends DuePaymentAttempt {
  cycle_key: string | null;
  hold_expires_at: Date;
  /** When a payment the provider still calls "pending" is released (24 h check window). */
  check_until: Date;
}

/**
 * The created/initialized attempts that can hold this member's obligation
 * lock on this collection (20261204100000), newest first. Read so a retry can
 * ask the provider about the blocking attempt instead of waiting for the sweep.
 */
export async function listLivePaymentAttemptsForMember(
  db: PaymentDb,
  collectionId: string,
  memberId: string,
): Promise<LiveMemberPaymentAttempt[]> {
  const rows = await call(db, (tx) =>
    tx<LiveMemberPaymentAttempt[]>`
      select attempt_id, reference, status, cycle_key, hold_expires_at, check_until, past_hold, past_check_window
      from app.live_payment_attempts_for_member(${collectionId}::uuid, ${memberId}::uuid)
    ` as Promise<LiveMemberPaymentAttempt[]>,
  );
  return [...rows];
}

// ── Late-success re-check (20261205100000) ──────────────────────────────────

export interface LateCheckAttempt {
  attempt_id: string;
  reference: string;
  status: PaymentAttemptStatus;
  /** How many times the re-check has claimed this attempt, this claim included. */
  checks: number;
  /** No later look will happen: what this look cannot settle is recorded for a person. */
  final_check: boolean;
  window_ends_at: Date;
}

/**
 * Claims closed (expired/failed) attempts that reached the provider and closed
 * less than `windowHours` ago, and are due another look. Locked SKIP LOCKED and
 * pushed out by a bounded backoff before this returns, so two workers never
 * take the same attempt. Changes no status.
 */
export async function claimPaymentAttemptsForLateCheck(
  db: PaymentDb,
  provider: string,
  limit: number,
  windowHours: number,
): Promise<LateCheckAttempt[]> {
  const rows = await call(db, (tx) =>
    tx<LateCheckAttempt[]>`
      select attempt_id, reference, status, checks, final_check, window_ends_at
      from app.claim_payment_attempts_for_late_check(${provider}, ${limit}::integer, ${windowHours}::integer)
    ` as Promise<LateCheckAttempt[]>,
  );
  return [...rows];
}

/** Records once that the late re-check could not settle a closed attempt. True when this call recorded it. */
export async function recordPaymentReconciliationException(
  db: PaymentDb,
  attemptId: string,
  kind: "late_check_unresolved",
  lastOutcome: string,
): Promise<boolean> {
  const rows = await call(db, (tx) =>
    tx<{ recorded: boolean }[]>`
      select app.record_payment_reconciliation_exception(${attemptId}::uuid, ${kind}, ${lastOutcome}) as recorded
    ` as Promise<{ recorded: boolean }[]>,
  );
  return rows[0]!.recorded;
}

// ── Operator payment review (20261205100100) ────────────────────────────────

export type PaymentReviewOutcome = "investigating" | "confirmed_unsuccessful" | "refund_required" | "settled";

export interface PaymentReviewQueueRow {
  reference: string;
  attempt_status: PaymentAttemptStatus;
  review_reason: string | null;
  exception_kind: string | null;
  community_name: string;
  collection_name: string;
  cycle_key: string | null;
  /** Integer kobo as a digit string. */
  amount_kobo: string;
  opened_at: Date;
  latest_outcome: PaymentReviewOutcome | null;
  latest_decision_at: Date | null;
}

/** Open review cases, oldest first. Operator connection only. */
export async function listPaymentReviewQueue(db: PaymentDb, limit = 50): Promise<PaymentReviewQueueRow[]> {
  const rows = await call(db, (tx) =>
    tx<PaymentReviewQueueRow[]>`
      select reference, attempt_status, review_reason, exception_kind, community_name, collection_name,
             cycle_key, amount_kobo::text as amount_kobo, opened_at, latest_outcome, latest_decision_at
      from app.payment_review_queue(${limit}::integer)
    ` as Promise<PaymentReviewQueueRow[]>,
  );
  return [...rows];
}

/** Everything about one case as the database assembles it (attempt, contributor, provider statements, history…). */
export async function getPaymentReviewCase(db: PaymentDb, reference: string): Promise<Record<string, unknown>> {
  const rows = await call(db, (tx) =>
    tx<{ c: Record<string, unknown> }[]>`select app.payment_review_case(${reference}) as c` as Promise<{ c: Record<string, unknown> }[]>,
  );
  return rows[0]!.c;
}

export interface ResolvePaymentReviewInput {
  reference: string;
  outcome: PaymentReviewOutcome;
  note: string;
  operatorUserId: string;
  /** The provider's own transaction id of the recorded statement the decision rests on (null for not_found / investigating). */
  evidenceTransactionId: string | null;
  /** The mapped status of that statement, or "not_found". */
  evidenceStatus: string | null;
}

export interface ResolvePaymentReviewResult {
  resolution_id: string;
  attempt_status: PaymentAttemptStatus;
  contribution_id: string | null;
}

export async function resolvePaymentReviewCase(
  db: PaymentDb,
  input: ResolvePaymentReviewInput,
): Promise<ResolvePaymentReviewResult> {
  const rows = await call(db, (tx) =>
    tx<ResolvePaymentReviewResult[]>`
      select * from app.resolve_payment_review(
        ${input.reference}, ${input.outcome}, ${input.note}, ${input.operatorUserId}::uuid,
        ${input.evidenceTransactionId}, ${input.evidenceStatus})
    ` as Promise<ResolvePaymentReviewResult[]>,
  );
  return rows[0]!;
}

// ── Receipt read (20261116100000) ───────────────────────────────────────────

export interface PaymentReceiptLine {
  name: string | null;
  quantity: number;
  /** Integer kobo as a digit string. */
  unit_price_kobo: string;
  amount_kobo: string;
}

/** A completed payment's receipt. Amounts are integer kobo as digit strings. */
export interface PaymentReceipt {
  reference: string;
  community_name: string;
  community_slug: string;
  collection_name: string;
  collection_slug: string;
  contributor_name: string;
  /** a***@example.com — the full address never leaves the database here. */
  contributor_email_masked: string | null;
  amount_kobo: string;
  contribution_kobo: string;
  platform_fee_kobo: string;
  gateway_fee_kobo: string;
  vat_kobo: string;
  total_fees_kobo: string;
  fee_bearer: "contributor_pays" | "community_absorbs";
  /** ISO timestamp. */
  paid_at: string;
  channel: string | null;
  lines: PaymentReceiptLine[];
}

/**
 * The receipt for a COMPLETED payment, by its KLK reference; null for any
 * other state or an unknown reference. Read through app.payment_receipt on
 * the server's own connection (no client role can call it).
 */
export async function getPaymentReceipt(db: PaymentDb, reference: string): Promise<PaymentReceipt | null> {
  const rows = await call(db, (tx) =>
    tx<{ receipt: PaymentReceipt | null }[]>`
      select app.payment_receipt(${reference}) as receipt
    ` as Promise<{ receipt: PaymentReceipt | null }[]>,
  );
  return rows[0]?.receipt ?? null;
}
