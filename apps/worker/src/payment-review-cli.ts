/**
 * payment-review-cli.ts — the Kolekto operator's tool for payments under
 * review (20261205100100). Backend-first: there is no staff web console yet
 * (Kolekto has no platform-staff role in the app), so this runs where the
 * worker runs, on the operator database connection that may execute the
 * payment functions. Organisers cannot reach any of it.
 *
 * From apps/worker, with the operator connection's environment (as the worker):
 *
 *   npm run payment-review -- list
 *   npm run payment-review -- show <KLK-reference>
 *   npm run payment-review -- resolve <KLK-reference> <outcome> --operator <kolekto-user-uuid> --note "<why>"
 *
 *   outcome: investigating | confirmed_unsuccessful | refund_required | settled
 *
 * `show` reads the case and asks the payment provider now (a read).
 * `resolve` asks the provider again, records its statement through T1 (and
 * T2 on a success) exactly as a webhook would, then asks the database to record
 * the decision — which it refuses unless that statement supports it. Every
 * decision is audited (payment.review_resolved, actor = the operator's account).
 * Output is JSON on stdout. Exit code 0 = done, 1 = refused/unavailable, 2 = usage.
 */

import { loadConfig, loadDatabaseUrl } from "@kolekto/config";
import type { PaymentReviewOutcome } from "@kolekto/db";
import { inspectPaymentReview, listOpenPaymentReviews, resolvePaymentReview } from "@kolekto/payments";
import postgres from "postgres";

import { paymentSweepAllowed } from "./payment-sweep.ts";

const OUTCOMES: readonly PaymentReviewOutcome[] = ["investigating", "confirmed_unsuccessful", "refund_required", "settled"];
const REFERENCE = /^KLK-[0-9A-HJKMNP-TV-Z]{26}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage(message: string): never {
  console.error(`payment-review: ${message}`);
  console.error("usage: list | show <reference> | resolve <reference> <outcome> --operator <user-uuid> --note <text>");
  process.exit(2);
}

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const print = (value: unknown): void => {
  console.log(JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v), 2));
};

async function main(argv: string[]): Promise<number> {
  const [command, reference, outcome, ...rest] = argv;
  if (command !== "list" && command !== "show" && command !== "resolve") usage("unknown command");
  if (command !== "list" && (!reference || !REFERENCE.test(reference))) usage("a KLK- payment reference is required");

  const sql = postgres(loadDatabaseUrl(), { max: 1, onnotice: () => {} });
  try {
    const { decision, context } = await paymentSweepAllowed(sql, loadConfig().environment);
    if (!context) {
      print({ error: "payment_functions_unavailable", decision });
      return 1;
    }

    if (command === "list") {
      print(await listOpenPaymentReviews(context, 200));
      return 0;
    }
    if (command === "show") {
      print(await inspectPaymentReview(context, reference!));
      return 0;
    }

    if (!outcome || !OUTCOMES.includes(outcome as PaymentReviewOutcome)) usage(`outcome must be one of ${OUTCOMES.join(", ")}`);
    const operator = option(rest, "--operator");
    const note = option(rest, "--note");
    if (!operator || !UUID.test(operator)) usage("--operator <kolekto-user-uuid> is required");
    if (!note || note.trim() === "") usage("--note <text> is required");

    const result = await resolvePaymentReview(context, {
      reference: reference!,
      outcome: outcome as PaymentReviewOutcome,
      note: note!,
      operatorUserId: operator!,
    });
    print(result);
    return result.kind === "recorded" ? 0 : 1;
  } finally {
    await sql.end();
  }
}

process.exitCode = await main(process.argv.slice(2));
