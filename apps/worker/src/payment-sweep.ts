/**
 * payment-sweep.ts — the worker side of the payment sweep (plan §4.3, O-14).
 *
 * The sweep itself lives in @kolekto/payments and is shared with the web
 * app's checkout retry. This file only decides whether this worker may run
 * it, against which provider, and builds what it needs.
 *
 * Which provider (20261204100000):
 *
 *   · Paystack, whenever PAYSTACK_SECRET_KEY and PAYSTACK_WEBHOOK_SECRET are
 *     configured for this process — in staging and production this is the
 *     only way an abandoned checkout is ever closed (Paystack sends no webhook
 *     for one). In `local`, only with the same opt-in the web app uses
 *     (KOLEKTO_LOCAL_PAYMENT_PROVIDER=paystack_test) and never with a live key.
 *   · The in-memory fake, in `local` only and only without that opt-in. A
 *     fake in this process has never seen the web process's checkouts, so it
 *     answers "not found" and the sweep expires what is past its hold — right
 *     for local fake checkouts, and it only ever claims `fake` attempts.
 *   · Otherwise off (staging/production with no Paystack key).
 *
 * The database side is feature-detected by exact signature: the sweep runs
 * only where this connection may execute the payment functions and the claim.
 * The least-privilege worker role has none of them by design (worker-guards.ts);
 * the operator connection runs payments, as with withdrawal transfers.
 *
 * Never fatal: the notification stages must keep running whatever happens here.
 */

import {
  createFakePaymentProvider,
  createPaystackPaymentProvider,
  type PaymentProvider,
  tryLoadPaystackConfigFromEnv,
} from "@kolekto/adapters";
import type { KolektoEnvironment } from "@kolekto/config";
import type { PaymentDb } from "@kolekto/db";
import {
  LATE_CHECK_WINDOW_HOURS,
  type LateCheckReport,
  lateCheckPaymentAttempts,
  type PaymentContext,
  type SweepReport,
  sweepPaymentAttempts,
} from "@kolekto/payments";
import type postgres from "postgres";

export const PAYMENT_SWEEP_INTERVAL_MS = 60_000;

/** What the sweep needs from the database, by exact signature. */
export const PAYMENT_SWEEP_FUNCTIONS: readonly string[] = Object.freeze([
  "app.claim_payment_attempts_for_reconciliation(text, integer)",
  "app.expire_payment_attempt(uuid)",
  "app.complete_payment_capture(uuid)",
  "app.record_provider_transaction(text, text, text, text, text, text, bigint, text, bigint, timestamptz, text, text, jsonb)",
]);

/** A dummy signing secret for the local fake. Not a Paystack key. */
const FAKE_WEBHOOK_SECRET = "test-webhook-secret-m8.5";

/** The value of KOLEKTO_LOCAL_PAYMENT_PROVIDER that opts local in to Paystack TEST mode (same as the web app). */
const LOCAL_PAYSTACK_TEST = "paystack_test";

export type PaymentSweepDecision =
  | { enabled: true; provider: "paystack" | "fake"; testMode: boolean }
  | { enabled: false; reason: string };

/**
 * Pure: which provider this worker's sweep uses, or why none. Reads the
 * environment only through the adapter's loader (invariant 4: Paystack env
 * names stay in packages/adapters, apart from the local opt-in flag).
 */
export function selectSweepProvider(
  environment: KolektoEnvironment,
  env: Readonly<Record<string, string | undefined>>,
): { provider: PaymentProvider; testMode: boolean } | { provider: null; reason: string } {
  const optIn = env["KOLEKTO_LOCAL_PAYMENT_PROVIDER"]?.trim() === LOCAL_PAYSTACK_TEST;
  if (environment === "local" && !optIn) {
    return {
      provider: createFakePaymentProvider({ webhookSecret: FAKE_WEBHOOK_SECRET, defaultScenario: "not_found" }),
      testMode: true,
    };
  }
  let config;
  try {
    config = tryLoadPaystackConfigFromEnv(env);
  } catch {
    return { provider: null, reason: "paystack_config_invalid" };
  }
  if (config === null) return { provider: null, reason: environment === "local" ? "paystack_test_opt_in_without_keys" : "no_paystack_key" };
  const provider = createPaystackPaymentProvider(config);
  // Local never talks to a live Paystack account.
  if (environment === "local" && !provider.testMode) return { provider: null, reason: "live_key_refused_in_local" };
  return { provider, testMode: provider.testMode };
}

export async function paymentSweepAllowed(
  sql: postgres.Sql<Record<string, never>>,
  environment: KolektoEnvironment,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<{ decision: PaymentSweepDecision; context: PaymentContext | null }> {
  const [row] = await sql<{ functions_ok: boolean | null }[]>`
    select bool_and(to_regprocedure(f) is not null
                    and has_function_privilege(current_user, to_regprocedure(f), 'EXECUTE')) as functions_ok
    from unnest(${PAYMENT_SWEEP_FUNCTIONS as string[]}::text[]) as f
  `;
  if (!row?.functions_ok) return { decision: { enabled: false, reason: "payment_functions_missing_or_not_executable" }, context: null };

  const selected = selectSweepProvider(environment, env);
  if (selected.provider === null) return { decision: { enabled: false, reason: selected.reason }, context: null };

  const db: PaymentDb = (fn) => sql.begin(fn) as ReturnType<typeof fn>;
  return {
    decision: { enabled: true, provider: selected.provider.name, testMode: selected.testMode },
    context: { db, provider: selected.provider },
  };
}

/**
 * One log line per run that did something; silence when nothing was due.
 * Counts and stable codes only — no reference, amount, name or email.
 * `past_window_unresolved` counts attempts past their 24 h check window that
 * the provider still would not settle (unanswered or refused): those need a
 * person, so the line is raised to severity "warning".
 */
export function sweepLogLine(report: SweepReport): Record<string, unknown> | null {
  if (report.examined === 0) return null;
  const counts: Record<string, number> = {};
  for (const { outcome } of report.outcomes) counts[outcome] = (counts[outcome] ?? 0) + 1;
  const codes = [...new Set(report.outcomes.flatMap((o) => (o.code ? [o.code] : [])))];
  const stuck = report.outcomes.filter(
    (o) => o.pastCheckWindow === true && (o.outcome === "provider_unavailable" || o.outcome === "error"),
  ).length;
  return {
    msg: "payment_sweep",
    examined: report.examined,
    ...counts,
    ...(codes.length > 0 ? { codes } : {}),
    ...(stuck > 0 ? { past_window_unresolved: stuck, severity: "warning" } : {}),
  };
}

// ── Late-success re-check of closed attempts (20261205100000) ───────────────

/**
 * How often the worker claims closed attempts for another look. Each
 * attempt's own schedule (15 min doubling, capped at 8 h, plus a last look
 * shortly before its 72 h window ends) is decided by the database claim; this
 * only bounds how soon a due attempt is picked up.
 */
export const LATE_CHECK_INTERVAL_MS = 5 * 60_000;

/** What the re-check needs from the database, by exact signature, beyond the sweep's own. */
export const LATE_CHECK_FUNCTIONS: readonly string[] = Object.freeze([
  "app.claim_payment_attempts_for_late_check(text, integer, integer)",
  "app.record_payment_reconciliation_exception(uuid, text, text)",
]);

/** Whether this connection may run the late re-check (functions installed and executable). */
export async function lateCheckAllowed(sql: postgres.Sql<Record<string, never>>): Promise<boolean> {
  const [row] = await sql<{ functions_ok: boolean | null }[]>`
    select bool_and(to_regprocedure(f) is not null
                    and has_function_privilege(current_user, to_regprocedure(f), 'EXECUTE')) as functions_ok
    from unnest(${LATE_CHECK_FUNCTIONS as string[]}::text[]) as f
  `;
  return row?.functions_ok === true;
}

/**
 * One log line per run that did something. Counts and stable codes only — no
 * reference, amount, name or email. A closed attempt found paid late
 * (`completed`/`needs_review`) and one left unresolved at the end of its
 * window (`unresolved_recorded`, or `unresolved_not_recorded` if even the
 * record failed) raise the line to "warning": a person should know.
 */
export function lateCheckLogLine(report: LateCheckReport): Record<string, unknown> | null {
  if (report.examined === 0) return null;
  const counts: Record<string, number> = {};
  for (const { outcome } of report.outcomes) counts[outcome] = (counts[outcome] ?? 0) + 1;
  const codes = [...new Set(report.outcomes.flatMap((o) => (o.code ? [o.code] : [])))];
  const recorded = report.outcomes.filter((o) => o.exceptionRecorded === true).length;
  const unrecorded = report.outcomes.filter(
    (o) => o.final === true && o.exceptionRecorded !== true &&
      (o.outcome === "still_pending" || o.outcome === "not_found" || o.outcome === "provider_unavailable" || o.outcome === "error"),
  ).length;
  const foundLate = (counts["completed"] ?? 0) + (counts["needs_review"] ?? 0);
  const warn = foundLate > 0 || recorded > 0 || unrecorded > 0;
  return {
    msg: "payment_late_check",
    examined: report.examined,
    ...counts,
    ...(codes.length > 0 ? { codes } : {}),
    ...(recorded > 0 ? { unresolved_recorded: recorded } : {}),
    ...(unrecorded > 0 ? { unresolved_not_recorded: unrecorded } : {}),
    ...(warn ? { severity: "warning" } : {}),
  };
}

export { LATE_CHECK_WINDOW_HOURS, lateCheckPaymentAttempts, sweepPaymentAttempts };
