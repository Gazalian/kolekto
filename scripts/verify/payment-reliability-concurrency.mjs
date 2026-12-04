#!/usr/bin/env node
/**
 * Payment reliability under genuine concurrent sessions
 * (migrations 20261204100000, 20261205100000, 20261205100100).
 *
 * WHY THIS IS NOT A pgTAP TEST. pgTAP runs in one session, so SKIP LOCKED and
 * row-lock waits can never be exercised there. Each scenario below runs its
 * competing calls on separate connections (separate backends), either with
 * one transaction held open or fired at the same moment.
 *
 *   R  reconciliation claim: a sweep holding 3 claimed attempts open does not
 *      block a second sweep, which gets exactly the other 3; two sweeps fired
 *      together never share an attempt; a claimed attempt is backed off.
 *   L  late-check claim: the same properties for closed (expired) attempts.
 *   D  duplicate late success: two sessions record the provider's success and
 *      run T2 for one expired attempt at once → one contribution, one journal.
 *   O  one obligation, two late successes on two different expired attempts at
 *      once → exactly one contribution; the other attempt is parked
 *      needs_review (already_paid), never settled.
 *   V  review settlement: two operators settle the same unrecognised-status
 *      case at once → one contribution; the loser is refused.
 *   C  checkout: two sessions start a payment for the same member and
 *      collection at once → one live attempt.
 *
 * Provider: no network. Provider statements are written the way the
 * orchestrator writes the fake provider's verify result.
 *
 * Fixture shortcut (scratch database only): hold_expires_at is frozen by the
 * attempt guard, so to make attempts "past their hold" one fixture connection
 * as supabase_admin sets session_replication_role = replica (triggers off for
 * THAT session only) and moves hold_expires_at / reconcile_after into the
 * past. No scenario connection runs with triggers off.
 *
 * SAFETY. Refuses unless current_database() starts with `kolekto_scratch` and
 * the host is this machine. Every fixture is this run's own (random ids).
 * Nothing is deleted. Clean-up is dropping the throwaway scratch database.
 *
 * Usage (itest stack):
 *   docker exec supabase_db_kolekto-itest psql -U supabase_admin -d postgres -c "create database kolekto_scratch_payrel"
 *   docker exec supabase_db_kolekto-itest sh -c "pg_dump -U supabase_admin -d postgres | psql -U supabase_admin -d kolekto_scratch_payrel -q"
 *   docker exec supabase_db_kolekto-itest psql -U postgres -d kolekto_scratch_payrel \
 *     -c "select pgmq.create('notification_events'); select pgmq.create('notification_events_held');"
 *   SCRATCH_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55422/kolekto_scratch_payrel \
 *   SCRATCH_ADMIN_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:55422/kolekto_scratch_payrel \
 *     node scripts/verify/payment-reliability-concurrency.mjs
 */

import postgres from "postgres";
import process from "node:process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const URL_ = process.env.SCRATCH_DATABASE_URL;
const ADMIN_URL = process.env.SCRATCH_ADMIN_DATABASE_URL;
if (!URL_ || !ADMIN_URL) {
  console.error("SCRATCH_DATABASE_URL and SCRATCH_ADMIN_DATABASE_URL are required (a kolekto_scratch* database on this machine).");
  process.exit(2);
}
for (const u of [URL_, ADMIN_URL]) {
  const host = new URL(u).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    console.error(`REFUSING: ${host} is not this machine.`);
    process.exit(2);
  }
}

const connect = (name, url = URL_) =>
  postgres(url, {
    max: 1,
    onnotice: () => {},
    connection: { application_name: `payrel-race-${name}`, lock_timeout: "20s", statement_timeout: "60000" },
  });

const admin = connect("admin");
const fixture = connect("fixture", ADMIN_URL);
for (const c of [admin, fixture]) {
  const [{ db }] = await c`select current_database() as db`;
  if (!db.startsWith("kolekto_scratch")) {
    console.error(`REFUSING: ${db} is not a kolekto_scratch* database.`);
    await admin.end();
    await fixture.end();
    process.exit(2);
  }
}

let passes = 0;
let failures = 0;
function check(condition, description, detail) {
  if (condition) {
    passes += 1;
    console.log(`  ok   ${description}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${description}${detail === undefined ? "" : ` — ${detail}`}`);
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const run = randomUUID().slice(0, 8);
const OWNER = randomUUID();
const SECOND = randomUUID();
const COMMUNITY = randomUUID();
const DUES = randomUUID(); // managed, all_members, fixed ₦5,000
const ALPHA = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const code = () => Array.from(randomBytes(5), (b) => ALPHA[b % ALPHA.length]).join("");
const phone = () => `+23480${String(10000000 + (randomBytes(4).readUInt32BE() % 89999999))}`;
const ref = () => `KLK-${Array.from(randomBytes(26), (b) => String(b % 10)).join("")}`;

const names = ["r1", "r2", "r3", "r4", "r5", "r6", "d", "o", "v", "c"];
const M = Object.fromEntries(names.map((n) => [n, { id: randomUUID(), mid: `PRC/${code()}` }]));

await admin.begin(async (tx) => {
  for (const [id, label] of [[OWNER, "owner"], [SECOND, "second"]]) {
    await tx`insert into auth.users (id, instance_id, aud, role, email)
             values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`${label}-${run}@scratch.example.test`})`;
    await tx`insert into public.users (id, full_name, email) values (${id}, ${`Race ${label} ${run}`}, ${`${label}-${run}@scratch.example.test`})
             on conflict (id) do update set full_name = excluded.full_name`;
  }
  await tx`insert into public.communities (id, slug, name, type, is_personal, created_by)
           values (${COMMUNITY}, ${`prc-${run}`}, ${`Scratch ${run}`}, 'social_group', false, ${OWNER})`;
  await tx`insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason)
           values (${COMMUNITY}, ${OWNER}, 'owner', 'Race Owner', 'created')`;
  await tx`insert into public.community_membership_id_settings (community_id, prefix, separator, suffix_length, enabled)
           values (${COMMUNITY}, 'PRC', '/', 5, true)`;
  for (const n of names) {
    await tx`insert into public.members (id, community_id, full_name, phone_e164, status, joined_via)
             values (${M[n].id}, ${COMMUNITY}, ${`Member ${n} ${run}`}, ${phone()}, 'active', 'manual')`;
    await tx`insert into public.membership_ids (community_id, member_id, membership_id, canonical_id, prefix, separator, last2)
             values (${COMMUNITY}, ${M[n].id}, ${M[n].mid}, app.canonical_membership_id(${M[n].mid}), 'PRC', '/', right(${M[n].mid}, 2))`;
  }
  await tx`insert into public.collections
             (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo,
              status, visibility, fee_mode, collect_attendee_details, close_when_target_reached, created_by)
           values (${DUES}, ${COMMUNITY}, ${`prc-${run}-dues`}, 'Scratch dues', 'dues', 'managed', 'fixed', 500000,
                   'active', 'unlisted', 'community_absorbs', false, false, ${OWNER})`;
});

// ── Helpers ─────────────────────────────────────────────────────────────────

async function issuePass(member) {
  const token = randomBytes(32).toString("hex");
  await admin`insert into public.membership_access_grants (token_hash, membership_id_id, member_id, collection_id, community_id, created_at, expires_at)
              select extensions.digest(${token}, 'sha256'), mi.id, mi.member_id, ${DUES}, mi.community_id, now(), now() + interval '30 minutes'
              from public.membership_ids mi where mi.member_id = ${member} and mi.revoked_at is null`;
  return token;
}

const checkout = (c, member, token, key, reference) => c`
  select * from app.create_payment_attempt(
    ${DUES}::uuid, ${`prc-${run}-${key}`}, ${reference}, 'fake', ${member}::uuid,
    'Race Payer', ${`payer-${run}@scratch.example.test`}, '+2348000000079', '{}'::jsonb, '{}'::text[],
    null, null, 500000, 2500, 7500, 0, 10000, 500000, 490000, 5000,
    'community_absorbs', '2026-11-founder', ${token})`;

/** A fresh initialized attempt for a member, returned with its reference. */
async function initializedAttempt(n, key) {
  const token = await issuePass(M[n].id);
  const reference = ref();
  const [att] = await checkout(admin, M[n].id, token, key, reference);
  await admin`select app.mark_payment_attempt_initialized(${att.attempt_id}, ${`fake_access_${key}`})`;
  return { id: att.attempt_id, reference };
}

/** FIXTURE ONLY: moves the stock hold into the past on the triggers-off fixture session. */
async function ageHold(ids) {
  await fixture.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.payment_attempts
               set created_at = now() - interval '31 minutes',
                   hold_expires_at = now() - interval '1 minute', reconcile_after = null
             where id = any(${ids}::uuid[])`;
  });
}
async function clearBackoff(ids, column) {
  await fixture.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    if (column === "reconcile_after") {
      await tx`update public.payment_attempts set reconcile_after = null where id = any(${ids}::uuid[])`;
    } else {
      await tx`update public.payment_attempts set late_check_after = null where id = any(${ids}::uuid[])`;
    }
  });
}

const statement = (c, reference, status, txn) => c`
  select status::text as s, review_reason from app.record_provider_transaction(
    ${reference}, 'fake', ${txn}, ${reference}, ${status}, ${status === "succeeded" ? "success" : status},
    500000, 'NGN', 7500, now(), 'card', null, '{"__fake": true}'::jsonb)`;

function track(promise) {
  const t = { done: false, value: undefined, error: undefined };
  t.settled = promise.then(
    (v) => Object.assign(t, { done: true, value: v }),
    (e) => Object.assign(t, { done: true, error: e }),
  );
  return t;
}

const obs = connect("observer");
const pid = async (c) => (await c`select pg_backend_pid() as p`)[0].p;
async function waitBlocked(waiterPid, blockerPid, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const [r] = await obs`select pg_blocking_pids(${waiterPid}::int) as b`;
    if ((r.b ?? []).map(Number).includes(Number(blockerPid))) return true;
    await sleep(50);
  }
  return false;
}

const ours = (rows, ids) => rows.map((r) => r.attempt_id).filter((id) => ids.includes(id));
const overlap = (a, b) => a.filter((x) => b.includes(x));

// ── R: reconciliation claim ─────────────────────────────────────────────────

console.log("\nR: the payment sweep's claim (FOR UPDATE SKIP LOCKED)");
const R = [];
for (const n of ["r1", "r2", "r3", "r4", "r5", "r6"]) R.push(await initializedAttempt(n, `${n}-sweep`));
const rIds = R.map((a) => a.id);
await ageHold(rIds);
{
  // Other due attempts in the scratch copy would share the queue; claim only within our ids by
  // asking for many and filtering, and confirm none of ours is skipped or duplicated.
  const A = connect("R-A");
  const B = connect("R-B");
  try {
    const [due] = await admin`select count(*)::int as n from public.payment_attempts
                              where provider = 'fake' and status in ('created','initialized','captured')
                                and (status = 'captured' or hold_expires_at <= now())
                                and (reconcile_after is null or reconcile_after <= now())
                                and not (id = any(${rIds}::uuid[]))`;
    check(due.n === 0, "R: the scratch copy holds no other due fake attempt (claims below are ours alone)", `${due.n} others`);

    await A.unsafe("begin");
    const aRows = await A`select * from app.claim_payment_attempts_for_reconciliation('fake', 3)`;
    const aOurs = ours(aRows, rIds);
    check(aOurs.length === 3, "R: sweep A claims 3 inside an open transaction", `${aOurs.length}`);

    const t0 = Date.now();
    const bRows = await B`select * from app.claim_payment_attempts_for_reconciliation('fake', 10)`;
    const bOurs = ours(bRows, rIds);
    check(Date.now() - t0 < 5000, "R: sweep B is not blocked by A's locked rows", `${Date.now() - t0} ms`);
    check(bOurs.length === 3 && overlap(aOurs, bOurs).length === 0,
      "R: sweep B gets exactly the other 3, none of A's", `B ${bOurs.length}, overlap ${overlap(aOurs, bOurs).length}`);
    await A.unsafe("commit");

    const again = ours(await admin`select * from app.claim_payment_attempts_for_reconciliation('fake', 10)`, rIds);
    check(again.length === 0, "R: once claimed, every attempt is backed off (a third sweep gets none)", `${again.length}`);
    const [chk] = await admin`select min(reconcile_checks)::int as lo, max(reconcile_checks)::int as hi,
                                     bool_and(reconcile_after > now()) as later,
                                     bool_and(status = 'initialized') as unchanged
                              from public.payment_attempts where id = any(${rIds}::uuid[])`;
    check(chk.lo === 1 && chk.hi === 1 && chk.later && chk.unchanged,
      "R: each attempt claimed exactly once (reconcile_checks = 1), pushed out, status unchanged", JSON.stringify(chk));

    // Fired at the same moment, many rounds.
    let shared = 0;
    let missing = 0;
    for (let round = 0; round < 10; round += 1) {
      await clearBackoff(rIds, "reconcile_after");
      const [x, y] = await Promise.all([
        A`select * from app.claim_payment_attempts_for_reconciliation('fake', 10)`,
        B`select * from app.claim_payment_attempts_for_reconciliation('fake', 10)`,
      ]);
      const [xo, yo] = [ours(x, rIds), ours(y, rIds)];
      shared += overlap(xo, yo).length;
      missing += 6 - new Set([...xo, ...yo]).size;
    }
    check(shared === 0, "R: 10 rounds of two simultaneous sweeps never shared an attempt", `${shared} shared`);
    check(missing === 0, "R: and between them claimed all 6 every round", `${missing} missing`);
    const [chk2] = await admin`select min(reconcile_checks)::int as lo, max(reconcile_checks)::int as hi
                               from public.payment_attempts where id = any(${rIds}::uuid[])`;
    check(chk2.lo === 11 && chk2.hi === 11, "R: every attempt counted exactly 11 claims (1 + 10 rounds)", JSON.stringify(chk2));
  } finally {
    await A.end();
    await B.end();
  }
}

// ── L: late-check claim ─────────────────────────────────────────────────────

console.log("\nL: the late-success re-check's claim (FOR UPDATE SKIP LOCKED)");
{
  for (const a of R) {
    const [{ s }] = await admin`select app.expire_payment_attempt(${a.id})::text as s`;
    if (s !== "expired") check(false, `L: fixture expire ${a.id}`, s);
  }
  const [st] = await admin`select bool_and(status = 'expired' and provider_access_code is not null) as ok
                           from public.payment_attempts where id = any(${rIds}::uuid[])`;
  check(st.ok, "L: the six attempts are expired and had reached the provider");
  const A = connect("L-A");
  const B = connect("L-B");
  try {
    await A.unsafe("begin");
    const aOurs = ours(await A`select * from app.claim_payment_attempts_for_late_check('fake', 3, 72)`, rIds);
    const t0 = Date.now();
    const bOurs = ours(await B`select * from app.claim_payment_attempts_for_late_check('fake', 10, 72)`, rIds);
    check(Date.now() - t0 < 5000 && aOurs.length === 3 && bOurs.length === 3 && overlap(aOurs, bOurs).length === 0,
      "L: with A's 3 claims open, B is not blocked and gets exactly the other 3",
      `A ${aOurs.length}, B ${bOurs.length}, overlap ${overlap(aOurs, bOurs).length}, ${Date.now() - t0} ms`);
    await A.unsafe("commit");
    const again = ours(await admin`select * from app.claim_payment_attempts_for_late_check('fake', 10, 72)`, rIds);
    check(again.length === 0, "L: a claimed closed attempt is backed off", `${again.length}`);

    let shared = 0;
    let missing = 0;
    for (let round = 0; round < 10; round += 1) {
      await clearBackoff(rIds, "late_check_after");
      const [x, y] = await Promise.all([
        A`select * from app.claim_payment_attempts_for_late_check('fake', 10, 72)`,
        B`select * from app.claim_payment_attempts_for_late_check('fake', 10, 72)`,
      ]);
      const [xo, yo] = [ours(x, rIds), ours(y, rIds)];
      shared += overlap(xo, yo).length;
      missing += 6 - new Set([...xo, ...yo]).size;
    }
    check(shared === 0 && missing === 0, "L: 10 rounds of two simultaneous re-checks: no attempt shared, none missed",
      `${shared} shared, ${missing} missing`);
    const [chk] = await admin`select min(late_checks)::int as lo, max(late_checks)::int as hi,
                                     bool_and(status = 'expired') as unchanged
                              from public.payment_attempts where id = any(${rIds}::uuid[])`;
    check(chk.lo === 11 && chk.hi === 11 && chk.unchanged, "L: 11 claims each, status unchanged", JSON.stringify(chk));
  } finally {
    await A.end();
    await B.end();
  }
}

// ── D: duplicate late success on one expired attempt ────────────────────────

console.log("\nD: the same late success delivered twice at once (webhook + re-check)");
{
  const a = await initializedAttempt("d", "d-late");
  await ageHold([a.id]);
  await admin`select app.expire_payment_attempt(${a.id})`;
  const A = connect("D-A");
  const B = connect("D-B");
  try {
    const txn = `FAKE_TXN_D_${run}`;
    const one = (c) =>
      c.begin(async (tx) => {
        const [rec] = await statement(tx, a.reference, "succeeded", txn);
        const [cap] = await tx`select * from app.complete_payment_capture(${a.id})`;
        return { rec: rec.s, cap: cap?.status, contribution: cap?.contribution_id };
      });
    const [x, y] = await Promise.allSettled([one(A), one(B)]);
    check(x.status === "fulfilled" && y.status === "fulfilled", "D: both deliveries finish without error",
      `${x.reason?.message ?? ""} ${y.reason?.message ?? ""}`);
    const cs = [x.value?.contribution, y.value?.contribution].filter(Boolean);
    check(cs.length === 2 && cs[0] === cs[1], "D: both report the same contribution");
    const [c] = await admin`select count(*)::int as n, sum(contribution_kobo)::bigint as k from public.contributions where attempt_id = ${a.id}`;
    check(c.n === 1 && Number(c.k) === 500000, "D: exactly one contribution, ₦5,000", JSON.stringify(c));
    const [j] = await admin`select count(*)::int as n from public.ledger_journals where idempotency_key = ${`capture:${a.id}`}`;
    check(j.n === 1, "D: exactly one capture journal", `${j.n}`);
    const [s] = await admin`select status::text as s from public.payment_attempts where id = ${a.id}`;
    check(s.s === "completed", "D: the attempt is completed", s.s);
  } finally {
    await A.end();
    await B.end();
  }
}

// ── O: one obligation, two late successes on two attempts ───────────────────

console.log("\nO: two expired attempts for the same obligation both turn out paid, at once");
{
  const first = await initializedAttempt("o", "o-first");
  await ageHold([first.id]);
  await admin`select app.expire_payment_attempt(${first.id})`;
  const second = await initializedAttempt("o", "o-second");
  await ageHold([second.id]);
  await admin`select app.expire_payment_attempt(${second.id})`;

  const A = connect("O-A");
  const B = connect("O-B");
  try {
    const one = (c, a, txn) =>
      c.begin(async (tx) => {
        await statement(tx, a.reference, "succeeded", txn);
        const [cap] = await tx`select * from app.complete_payment_capture(${a.id})`;
        return cap;
      });
    const res = await Promise.allSettled([one(A, first, `FAKE_TXN_O1_${run}`), one(B, second, `FAKE_TXN_O2_${run}`)]);
    check(res.every((r) => r.status === "fulfilled"), "O: both captures finish without error",
      res.map((r) => r.reason?.message ?? "").join(" "));
    const rows = await admin`select a.status::text as s, a.review_reason as r,
                                    (select count(*)::int from public.contributions c where c.attempt_id = a.id) as n
                             from public.payment_attempts a where a.id in (${first.id}, ${second.id}) order by a.status`;
    const completed = rows.filter((r) => r.s === "completed");
    const parked = rows.filter((r) => r.s === "needs_review");
    check(completed.length === 1 && completed[0].n === 1, "O: exactly one attempt completed with one contribution", JSON.stringify(rows));
    check(parked.length === 1 && parked[0].n === 0 && parked[0].r === "already_paid",
      "O: the other is parked needs_review/already_paid with no contribution", JSON.stringify(rows));
    const [c] = await admin`select count(*)::int as n from public.contributions c
                            join public.payment_attempts a on a.id = c.attempt_id
                            where a.member_id = ${M.o.id} and a.collection_id = ${DUES}`;
    check(c.n === 1, "O: the member has exactly one contribution for the collection", `${c.n}`);
  } finally {
    await A.end();
    await B.end();
  }
}

// ── V: two operators settle the same review case at once ────────────────────

console.log("\nV: concurrent review settlement of one unrecognised-status payment");
{
  const a = await initializedAttempt("v", "v-review");
  const [u] = await statement(admin, a.reference, "unrecognised", `FAKE_TXN_VU_${run}`);
  check(u.s === "needs_review" && u.review_reason === "provider_status_unrecognised", "V: parked for an unrecognised status");
  const txn = `FAKE_TXN_VS_${run}`;
  const [s] = await statement(admin, a.reference, "succeeded", txn);
  check(s.s === "needs_review", "V: the later success is recorded as evidence only (still needs_review)", s.s);

  const A = connect("V-A");
  const B = connect("V-B");
  try {
    const aPid = await pid(A);
    const bPid = await pid(B);
    const resolve = (c, op) => c`select * from app.resolve_payment_review(${a.reference}, 'settled', 'concurrency test', ${op}, ${txn}, 'succeeded')`;
    await A.unsafe("begin");
    const [ra] = await resolve(A, OWNER);
    check(ra.attempt_status === "completed" && ra.contribution_id, "V: operator A settles it (uncommitted)", JSON.stringify(ra));
    await B.unsafe("begin");
    const pB = track(resolve(B, SECOND));
    check(await waitBlocked(bPid, aPid), "V: operator B waits on A's lock on the attempt");
    await A.unsafe("commit");
    await pB.settled;
    await B.unsafe("rollback");
    check(pB.error && /REVIEW_CASE_NOT_OPEN/.test(pB.error.message), "V: after A commits, B is refused (case closed)",
      pB.error?.message ?? JSON.stringify(pB.value));
    const [c] = await admin`select count(*)::int as n from public.contributions where attempt_id = ${a.id}`;
    check(c.n === 1, "V: exactly one contribution", `${c.n}`);
    const [r] = await admin`select count(*)::int as n from public.payment_review_resolutions where attempt_id = ${a.id}`;
    check(r.n === 1, "V: exactly one recorded decision", `${r.n}`);
  } catch (e) {
    check(false, "V: unexpected error", e.message);
  } finally {
    await A.end();
    await B.end();
  }
}

// ── C: two checkouts for the same member at once ────────────────────────────

// The member's obligation exists before checkout (as when the collection was
// assigned). Without one (a member added after publish on an all-members
// collection), the obligation is created at capture, the one-live-attempt
// index cannot apply, and a duplicate payment is caught at capture instead
// (scenario O: needs_review/already_paid) — pre-existing design, 20261114100000.
console.log("\nC: two checkouts for the same member and collection at the same moment");
{
  const A = connect("C-A");
  const B = connect("C-B");
  try {
    await admin`insert into public.obligations (community_id, collection_id, member_id, expected_amount_kobo, assigned_by)
                values (${COMMUNITY}, ${DUES}, ${M.c.id}, 500000, ${OWNER})`;
    const [t1, t2] = [await issuePass(M.c.id), await issuePass(M.c.id)];
    const res = await Promise.allSettled([
      A.begin((tx) => checkout(tx, M.c.id, t1, "c-one", ref())),
      B.begin((tx) => checkout(tx, M.c.id, t2, "c-two", ref())),
    ]);
    const ok = res.filter((r) => r.status === "fulfilled");
    const refused = res.filter((r) => r.status === "rejected");
    const [live] = await admin`select count(*)::int as n from public.payment_attempts
                               where member_id = ${M.c.id} and collection_id = ${DUES} and status in ('created','initialized')`;
    check(live.n === 1, "C: exactly one live attempt exists", `${live.n}`);
    check(ok.length === 1 && refused.length === 1 && /PAYMENT_IN_PROGRESS|duplicate key|unique/i.test(refused[0].reason?.message ?? ""),
      "C: one checkout succeeded, the other was refused as in progress",
      res.map((r) => (r.status === "fulfilled" ? "ok" : r.reason?.message)).join(" | "));
  } finally {
    await A.end();
    await B.end();
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
await obs.end();
await admin.end();
await fixture.end();
process.exit(failures === 0 ? 0 : 1);
