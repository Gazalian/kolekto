#!/usr/bin/env node
/**
 * Option and item stock under genuine concurrent sessions, with the organiser
 * editing quantities while people are buying (migration 20261213100000).
 *
 * WHY THIS IS NOT A pgTAP TEST. pgTAP runs in one session inside one
 * transaction, so a row-lock wait, a stale snapshot or two checkouts racing
 * for the last unit can never happen there. Every scenario below puts the
 * competing calls on separate connections (separate backends). Where the
 * claim is "B waits for A", A's transaction is held open and the script
 * proves B is blocked on A (pg_blocking_pids) before letting A finish.
 *
 *   L  last units: 12 buyers want 1 each of the last 3, released at the same
 *      moment → exactly 3 reserve, 9 are refused SOLD_OUT; captured, the
 *      option is sold to its limit and no further. Tiers and items.
 *   T  two buyers, the final 2 units, each wants both: 20 rounds fired
 *      together → one wins every round, never both. Tiers and items.
 *   H  a checkout holds units → the organiser cannot lower the quantity
 *      below sold + held; lowering to exactly that works, sells nothing more,
 *      and the held checkout still completes (never needs_review).
 *   K  a checkout's transaction is open → the organiser's quantity edit waits
 *      for it, then sees its hold and refuses to go below it.
 *   E  the organiser's edit is open → a checkout waits for it, then obeys the
 *      new quantity (lowered: SOLD_OUT; raised: succeeds; rolled back: old).
 *   C  a capture is open → the quantity edit waits, then counts the units as
 *      sold; and an edit open → the capture waits, then completes.
 *   U  an option sold while unlimited is given a limit while buyers race it.
 *   D  the same payment captured on two sessions at once → one contribution,
 *      units counted once.
 *   S  storm: 6 buyers checking out and capturing while the organiser keeps
 *      changing the quantity; an observer samples sold + held ≤ limit the
 *      whole time; at the end every number reconciles.
 *
 * Every count is checked two ways: through the functions under test
 * (app.collection_option_units, app.stock_remaining,
 * app.get_public_collection_stock) and through an independent query of the
 * raw rows (contribution_lines of applied contributions, live reservations).
 *
 * Provider: no network. Provider statements are written the way the
 * orchestrator writes the fake provider's verify result.
 *
 * SAFETY. Refuses unless current_database() starts with `kolekto_scratch` and
 * the host is this machine. Every fixture is this run's own (random ids).
 * Nothing is deleted. Clean-up is dropping the throwaway scratch database.
 *
 * Usage (itest stack):
 *   docker exec supabase_db_kolekto-itest psql -U supabase_admin -d postgres -c "create database kolekto_scratch_stock"
 *   docker exec supabase_db_kolekto-itest sh -c "pg_dump -U supabase_admin -d postgres | psql -U supabase_admin -d kolekto_scratch_stock -q"
 *   docker exec supabase_db_kolekto-itest psql -U postgres -d kolekto_scratch_stock \
 *     -c "select pgmq.create('notification_events'); select pgmq.create('notification_events_held');"
 *   SCRATCH_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55422/kolekto_scratch_stock \
 *     node scripts/verify/option-stock-concurrency.mjs
 *   docker exec supabase_db_kolekto-itest psql -U supabase_admin -d postgres -c "drop database kolekto_scratch_stock"
 */

import postgres from "postgres";
import process from "node:process";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const URL_ = process.env.SCRATCH_DATABASE_URL;
if (!URL_) {
  console.error("SCRATCH_DATABASE_URL is required (a kolekto_scratch* database on this machine).");
  process.exit(2);
}
if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(new URL(URL_).hostname)) {
  console.error(`REFUSING: ${new URL(URL_).hostname} is not this machine.`);
  process.exit(2);
}

const opened = [];
const connect = (name) => {
  const c = postgres(URL_, {
    max: 1,
    onnotice: () => {},
    connection: { application_name: `stock-race-${name}`, lock_timeout: "20s", statement_timeout: "60000" },
  });
  opened.push(c);
  return c;
};

const admin = connect("admin");
const obs = connect("observer");
{
  const [{ db }] = await admin`select current_database() as db`;
  if (!db.startsWith("kolekto_scratch")) {
    console.error(`REFUSING: ${db} is not a kolekto_scratch* database.`);
    await Promise.all(opened.map((c) => c.end()));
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
const COMMUNITY = randomUUID();
const PRICE = 500000; // ₦5,000 a unit; divisible by 200 so the fee arithmetic is exact

await admin.begin(async (tx) => {
  await tx`insert into auth.users (id, instance_id, aud, role, email)
           values (${OWNER}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${`owner-${run}@scratch.example.test`})`;
  await tx`insert into public.users (id, full_name, email) values (${OWNER}, ${`Stock owner ${run}`}, ${`owner-${run}@scratch.example.test`})
           on conflict (id) do update set full_name = excluded.full_name`;
  await tx`insert into public.communities (id, slug, name, type, is_personal, created_by)
           values (${COMMUNITY}, ${`stock-${run}`}, ${`Scratch stock ${run}`}, 'social_group', false, ${OWNER})`;
  await tx`insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason)
           values (${COMMUNITY}, ${OWNER}, 'owner', 'Stock Owner', 'created')`;
});

let collectionCount = 0;
/**
 * A published (active, public, open) collection selling one option, plus
 * any extra rows. kind: "tier" (an event's tickets) or "item" (a catalogue).
 */
async function offer(kind, limit, extra = []) {
  collectionCount += 1;
  const collection = randomUUID();
  const rows = [{ id: randomUUID(), name: "Seat", limit }, ...extra.map((e) => ({ id: randomUUID(), ...e }))];
  await admin.begin(async (tx) => {
    await tx`insert into public.collections
               (id, community_id, slug, name, category, participation_mode, amount_model,
                status, visibility, fee_mode, created_by)
             values (${collection}, ${COMMUNITY}, ${`stock-${run}-${collectionCount}`}, ${`Stock ${collectionCount}`},
                     ${kind === "tier" ? "event" : "items"}, 'open', ${kind === "tier" ? "tiers" : "items"},
                     'active', 'public', 'contributor_pays', ${OWNER})`;
    for (const [index, row] of rows.entries()) {
      if (kind === "tier") {
        await tx`insert into public.collection_tiers (id, collection_id, community_id, name, price_kobo, quantity_limit, hidden, sort_order)
                 values (${row.id}, ${collection}, ${COMMUNITY}, ${row.name}, ${PRICE}, ${row.limit}, false, ${index})`;
      } else {
        await tx`insert into public.collection_items (id, collection_id, community_id, name, price_kobo, quantity_available, hidden, sort_order)
                 values (${row.id}, ${collection}, ${COMMUNITY}, ${row.name}, ${PRICE}, ${row.limit}, false, ${index})`;
      }
    }
  });
  return { kind, collection, id: rows[0].id, rows };
}

// ── Purchases (the server's owner connection, as the app's checkout runs) ────

let keyCount = 0;
const ref = () => `KLK-${Array.from(randomBytes(26), (b) => String(b % 10)).join("")}`;
const line = (o, quantity) => [o.kind === "tier" ? { tier_id: o.id, quantity } : { item_id: o.id, quantity }];

/** A checkout for `quantity` of the offer's first row. Contributor pays 0.5% + 1.5%, 1% provider estimate. */
async function checkout(c, o, quantity) {
  keyCount += 1;
  const reference = ref();
  const C = quantity * PRICE;
  const [row] = await c`
    select attempt_id from app.create_payment_attempt(
      ${o.collection}::uuid, ${`stock-${run}-key-${String(keyCount).padStart(6, "0")}`}, ${reference}, 'fake', null,
      'Race Buyer', ${`buyer-${run}@scratch.example.test`}, '+2348000000000', '{}'::jsonb, '{}'::text[],
      ${c.json(line(o, quantity))}, null,
      ${C}, ${C / 200}, ${(C * 3) / 200}, 0, ${C / 50}, ${C + C / 50}, ${C}, ${C / 100},
      'contributor_pays', '2026-11-founder', null)`;
  return { id: row.attempt_id, reference, quantity };
}

/** The provider's success, then the capture that makes the contribution, in one transaction. */
async function capture(c, attempt) {
  return c.begin(async (tx) => {
    const [{ amount }] = await tx`select amount_kobo::bigint as amount from public.payment_attempts where id = ${attempt.id}`;
    await tx`select app.record_provider_transaction(
               ${attempt.reference}, 'fake', ${`FAKE_TXN_${attempt.reference.slice(4, 24)}`}, ${attempt.reference},
               'succeeded', 'succeeded', ${amount}, 'NGN', 1000, now(), 'card', null, '{"__fake": true}'::jsonb)`;
    const [cap] = await tx`select contribution_id, status::text as status from app.complete_payment_capture(${attempt.id})`;
    return cap;
  });
}

// ── Organiser edits (a signed-in officer, through the same functions Settings calls) ──

const asOwnerIn = async (tx) => {
  await tx`select set_config('role', 'authenticated', true)`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: OWNER, role: "authenticated" })}, true)`;
};

/** The whole list as Settings sends it, with the first row's quantity changed. */
function payload(o, firstLimit) {
  return o.rows.map((row, index) => {
    const limit = index === 0 ? firstLimit : row.limit;
    return o.kind === "tier"
      ? { id: row.id, name: row.name, price_kobo: String(PRICE), quantity_limit: limit ?? null, sort_order: index }
      : { id: row.id, name: row.name, price_kobo: String(PRICE), quantity_available: limit ?? null, sort_order: index };
  });
}
const setQuantity = (tx, o, limit) =>
  o.kind === "tier"
    ? tx`select app.set_collection_tiers(${o.collection}::uuid, ${tx.json(payload(o, limit))})`
    : tx`select app.set_collection_items(${o.collection}::uuid, ${tx.json(payload(o, limit))})`;

/** A committed quantity edit. Resolves to "ok" or the refusal code. */
async function editQuantity(c, o, limit) {
  try {
    await c.begin(async (tx) => {
      await asOwnerIn(tx);
      await setQuantity(tx, o, limit);
    });
    o.rows[0].limit = limit;
    return "ok";
  } catch (e) {
    return code(e);
  }
}

const code = (e) => /^([A-Z_]+):/.exec(e?.message ?? "")?.[1] ?? e?.message ?? String(e);

// ── What the numbers are ────────────────────────────────────────────────────

/**
 * One snapshot (one statement): the row's limit, and sold / held / converted
 * counted from the raw rows, beside what the functions under test report.
 */
async function stock(c, o) {
  const tier = o.kind === "tier" ? o.id : null;
  const item = o.kind === "item" ? o.id : null;
  const [r] = await c`
    with raw as (
      select
        (select coalesce(t.quantity_limit, i.quantity_available)
           from (select 1) one
           left join public.collection_tiers t on t.id = ${tier}::uuid
           left join public.collection_items i on i.id = ${item}::uuid) as lim,
        (select coalesce(sum(l.quantity), 0)::int from public.contribution_lines l
           join public.contributions c on c.id = l.contribution_id
          where c.status = 'applied' and (l.tier_id = ${tier}::uuid or l.item_id = ${item}::uuid)) as sold,
        (select coalesce(sum(s.quantity), 0)::int from public.stock_reservations s
          where s.status = 'reserved' and s.expires_at > now() and (s.tier_id = ${tier}::uuid or s.item_id = ${item}::uuid))
        + (select coalesce(sum(pl.quantity), 0)::int from public.payment_attempt_lines pl
             join public.payment_attempts pa on pa.id = pl.attempt_id
            where pa.status in ('created', 'initialized', 'captured') and pa.hold_expires_at > now()
              and (pl.tier_id = ${tier}::uuid or pl.item_id = ${item}::uuid)
              and not exists (select 1 from public.stock_reservations x where x.attempt_id = pl.attempt_id and x.line_no = pl.line_no)) as held,
        (select coalesce(sum(s.quantity), 0)::int from public.stock_reservations s
          where s.status = 'converted' and (s.tier_id = ${tier}::uuid or s.item_id = ${item}::uuid)) as converted,
        (select count(*)::int from public.payment_attempts pa
          where pa.status = 'needs_review' and exists (select 1 from public.payment_attempt_lines pl
            where pl.attempt_id = pa.id and (pl.tier_id = ${tier}::uuid or pl.item_id = ${item}::uuid))) as review
    )
    select raw.*,
           u.sold::int as fn_sold, u.held::int as fn_held,
           app.stock_remaining(${tier}::uuid, ${item}::uuid, null, now()) as fn_remaining,
           (select p.remaining from app.get_public_collection_stock(${o.collection}::uuid) p
             where p.tier_id is not distinct from ${tier}::uuid and p.item_id is not distinct from ${item}::uuid) as public_remaining
    from raw, app.collection_option_units(${tier}::uuid, ${item}::uuid, now()) u`;
  return r;
}

/** Sold, held and remaining agree between the raw rows and every function, and never exceed the limit. */
async function reconciles(o, label, expect = {}) {
  const s = await stock(admin, o);
  const detail = JSON.stringify(s);
  check(s.sold === s.fn_sold && s.held === s.fn_held, `${label}: the functions' sold/held match the raw rows`, detail);
  check(s.sold === s.converted, `${label}: every sold unit has exactly one converted reservation behind it`, detail);
  if (s.lim !== null) {
    check(s.sold + s.held <= s.lim, `${label}: sold + held never exceeds the limit`, detail);
    check(s.fn_remaining === s.lim - s.sold - s.held, `${label}: stock_remaining = limit − sold − held`, detail);
    check(
      s.public_remaining === Math.max(s.lim - s.sold - s.held, 0),
      `${label}: the public page shows the same remaining`,
      detail,
    );
  }
  check(s.review === 0, `${label}: no payment for it was sent to review`, detail);
  for (const [k, v] of Object.entries(expect)) check(s[k] === v, `${label}: ${k} = ${v}`, detail);
  return s;
}

const pid = async (c) => (await c`select pg_backend_pid() as p`)[0].p;
async function waitBlocked(waiterPid, blockerPid, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const [r] = await obs`select pg_blocking_pids(${waiterPid}::int) as b`;
    const b = (r.b ?? []).map(Number);
    if (blockerPid === null ? b.length > 0 : b.includes(Number(blockerPid))) return true;
    await sleep(25);
  }
  return false;
}
function track(promise) {
  const t = { done: false, value: undefined, error: undefined };
  t.settled = promise.then(
    (v) => Object.assign(t, { done: true, value: v }),
    (e) => Object.assign(t, { done: true, error: e }),
  );
  return t;
}
const settle = async (ps) => (await Promise.allSettled(ps)).map((r) => (r.status === "fulfilled" ? "ok" : code(r.reason)));
const counts = (outcomes) => outcomes.reduce((m, o) => ({ ...m, [o]: (m[o] ?? 0) + 1 }), {});

/**
 * Holds the option row FOR UPDATE on a gate connection, starts `calls`, waits
 * until every one of them is blocked behind the gate, then opens it — so they
 * are all in flight at once and race for the row the moment it is free.
 */
async function released(o, calls) {
  const gate = connect(`gate-${o.id.slice(0, 4)}`);
  const conns = calls.map((_, i) => connect(`racer-${i}`));
  try {
    const gatePid = await pid(gate);
    await gate.unsafe("begin");
    await gate.unsafe(`select 1 from public.collection_${o.kind === "tier" ? "tiers" : "items"} where id = $1 for update`, [o.id]);
    const pids = await Promise.all(conns.map(pid));
    const running = calls.map((call, i) => call(conns[i]));
    // Waiters on one row queue behind each other: only the first is blocked by
    // the gate itself, the rest by the waiter ahead. All must be waiting.
    const waiting = await Promise.all(pids.map((p) => waitBlocked(p, null)));
    const [{ n: onGate }] = await obs`select count(*)::int as n from unnest(${pids}::int[]) p
                                      where ${gatePid}::int = any(pg_blocking_pids(p))`;
    await gate.unsafe("commit");
    return { outcomes: await settle(running), allBlocked: waiting.every(Boolean) && onGate >= 1 };
  } finally {
    await Promise.all([gate, ...conns].map((c) => c.end()));
  }
}

// ── L: many buyers, the last 3 units ────────────────────────────────────────

for (const kind of ["tier", "item"]) {
  console.log(`\nL (${kind}): 12 buyers released together for the last 3 of 5`);
  const o = await offer(kind, 5);
  for (const a of [await checkout(admin, o, 1), await checkout(admin, o, 1)]) await capture(admin, a);
  await reconciles(o, `L ${kind} before`, { sold: 2, held: 0 });

  const attempts = [];
  const { outcomes, allBlocked } = await released(
    o,
    Array.from({ length: 12 }, () => async (c) => attempts.push(await checkout(c, o, 1))),
  );
  check(allBlocked, `L ${kind}: all 12 checkouts were in flight at once (all waiting, the first on the gate)`);
  const tally = counts(outcomes);
  check(tally.ok === 3 && tally.SOLD_OUT === 9, `L ${kind}: exactly 3 reserved, 9 refused SOLD_OUT`, JSON.stringify(tally));
  await reconciles(o, `L ${kind} after checkout`, { sold: 2, held: 3, fn_remaining: 0, public_remaining: 0 });

  const caps = await Promise.all(attempts.map((a, i) => capture(connect(`L-cap-${i}`), a)));
  check(caps.every((c) => c.status === "completed"), `L ${kind}: all 3 captures complete (none needs_review)`, JSON.stringify(caps));
  await reconciles(o, `L ${kind} after capture`, { sold: 5, held: 0, fn_remaining: 0 });
  const late = await settle([checkout(admin, o, 1)]);
  check(late[0] === "SOLD_OUT", `L ${kind}: a 13th buyer afterwards is refused`, late[0]);
}

// ── T: two buyers, both want the final 2 ────────────────────────────────────

for (const kind of ["tier", "item"]) {
  console.log(`\nT (${kind}): two buyers each want the final 2, 20 rounds fired together`);
  let bothWon = 0;
  let noneWon = 0;
  let bad = 0;
  const A = connect("T-A");
  const B = connect("T-B");
  for (let round = 0; round < 20; round += 1) {
    const o = await offer(kind, 2);
    const outcomes = await settle([checkout(A, o, 2), checkout(B, o, 2)]);
    const t = counts(outcomes);
    if (t.ok === 2) bothWon += 1;
    if (!t.ok) noneWon += 1;
    if (t.ok === 1 && t.SOLD_OUT !== 1) bad += 1;
    const s = await stock(admin, o);
    if (s.held !== 2 || s.sold !== 0) bad += 1;
  }
  check(bothWon === 0, `T ${kind}: both buyers never both got the final 2`, `${bothWon} rounds`);
  check(noneWon === 0 && bad === 0, `T ${kind}: every round exactly one won, the other was SOLD_OUT, 2 held`, `${noneWon} none, ${bad} bad`);
}

// ── H: a checkout holds units; the organiser lowers the quantity ────────────

console.log("\nH: the organiser lowers the quantity while a checkout holds units");
{
  const o = await offer("tier", 10, [{ name: "Other", limit: 50 }]);
  for (const q of [2, 2]) await capture(admin, await checkout(admin, o, q));
  const held = await checkout(admin, o, 3);
  await reconciles(o, "H before", { sold: 4, held: 3 });
  check((await editQuantity(admin, o, 6)) === "QUANTITY_BELOW_SOLD", "H: 6 is refused (4 sold + 3 in checkout = 7)");
  check((await editQuantity(admin, o, 7)) === "ok", "H: 7 (exactly sold + held) is accepted");
  await reconciles(o, "H at 7", { lim: 7, fn_remaining: 0, public_remaining: 0 });
  const extra = await settle([checkout(admin, o, 1)]);
  check(extra[0] === "SOLD_OUT", "H: nobody else can buy", extra[0]);
  const cap = await capture(admin, held);
  check(cap.status === "completed", "H: the held checkout still completes, not needs_review", JSON.stringify(cap));
  await reconciles(o, "H after capture", { sold: 7, held: 0, lim: 7 });
}

// ── K: a checkout transaction is open while the organiser edits ─────────────

console.log("\nK: the organiser's edit waits for an open checkout, then counts its hold");
for (const kind of ["tier", "item"]) {
  const o = await offer(kind, 10);
  await capture(admin, await checkout(admin, o, 4));
  const A = connect("K-A");
  const B = connect("K-B");
  try {
    const [aPid, bPid] = [await pid(A), await pid(B)];
    await A.unsafe("begin");
    await checkout(A, o, 3); // reserved, uncommitted, option row locked
    const edit = track(editQuantity(B, o, 4)); // valid if A did not exist
    check(await waitBlocked(bPid, aPid), `K ${kind}: the edit waits on the open checkout`);
    check(!edit.done, `K ${kind}: and has not finished while it waits`);
    await A.unsafe("commit");
    await edit.settled;
    check(edit.value === "QUANTITY_BELOW_SOLD", `K ${kind}: after the checkout commits, 4 is refused (4 sold + 3 held)`, edit.value);
    await reconciles(o, `K ${kind}`, { lim: 10, sold: 4, held: 3 });
  } finally {
    await A.end();
    await B.end();
  }
}

// ── E: the organiser's edit is open while a buyer checks out ────────────────

console.log("\nE: a checkout waits for an open edit, then obeys it");
for (const kind of ["tier", "item"]) {
  for (const [label, from, to, finish, expected] of [
    ["lowered to what is sold", 10, 4, "commit", "SOLD_OUT"],
    ["raised from sold out", 4, 6, "commit", "ok"],
    ["lowered, then rolled back", 10, 4, "rollback", "ok"],
  ]) {
    const o = await offer(kind, from);
    await capture(admin, await checkout(admin, o, 4));
    const A = connect("E-A");
    const B = connect("E-B");
    try {
      const [aPid, bPid] = [await pid(A), await pid(B)];
      await B.unsafe("begin");
      await asOwnerIn(B);
      await setQuantity(B, o, to); // uncommitted
      const buy = track(checkout(A, o, 1));
      check(await waitBlocked(aPid, bPid), `E ${kind} ${label}: the checkout waits on the open edit`);
      await B.unsafe(finish);
      if (finish === "commit") o.rows[0].limit = to;
      await buy.settled;
      const outcome = buy.error ? code(buy.error) : "ok";
      check(outcome === expected, `E ${kind} ${label}: then ${expected}`, outcome);
      await reconciles(o, `E ${kind} ${label}`, { lim: finish === "commit" ? to : from });
    } finally {
      await A.end();
      await B.end();
    }
  }
}

// ── C: capture and edit at the same time ────────────────────────────────────

console.log("\nC: a quantity edit and a capture at the same time");
{
  // Capture open → the edit waits, then counts the units as sold.
  const o = await offer("tier", 5);
  await capture(admin, await checkout(admin, o, 3));
  const held = await checkout(admin, o, 2);
  const A = connect("C-A");
  const B = connect("C-B");
  try {
    const [aPid, bPid] = [await pid(A), await pid(B)];
    await A.unsafe("begin");
    const [{ amount }] = await A`select amount_kobo::bigint as amount from public.payment_attempts where id = ${held.id}`;
    await A`select app.record_provider_transaction(${held.reference}, 'fake', ${`FAKE_TXN_C_${run}`}, ${held.reference},
              'succeeded', 'succeeded', ${amount}, 'NGN', 1000, now(), 'card', null, '{"__fake": true}'::jsonb)`;
    const [cap] = await A`select status::text as status from app.complete_payment_capture(${held.id})`;
    check(cap.status === "completed", "C: capture completed inside its open transaction", cap.status);
    const edit = track(editQuantity(B, o, 4));
    check(await waitBlocked(bPid, aPid), "C: the edit waits on the open capture");
    await A.unsafe("commit");
    await edit.settled;
    check(edit.value === "QUANTITY_BELOW_SOLD", "C: after the capture commits, 4 is refused (5 sold)", edit.value);
    await reconciles(o, "C capture first", { sold: 5, held: 0, lim: 5 });
  } finally {
    await A.end();
    await B.end();
  }
}
{
  // Edit open (lowered to exactly sold + held) → the capture waits, then completes.
  const o = await offer("item", 9);
  await capture(admin, await checkout(admin, o, 3));
  const held = await checkout(admin, o, 2);
  const A = connect("C2-A");
  const B = connect("C2-B");
  try {
    const [aPid, bPid] = [await pid(A), await pid(B)];
    await B.unsafe("begin");
    await asOwnerIn(B);
    await setQuantity(B, o, 5);
    const cap = track(capture(A, held));
    check(await waitBlocked(aPid, bPid), "C: the capture waits on the open edit");
    await B.unsafe("commit");
    o.rows[0].limit = 5;
    await cap.settled;
    check(cap.value?.status === "completed", "C: then completes at the new quantity (not needs_review)",
      JSON.stringify(cap.value ?? code(cap.error)));
    await reconciles(o, "C edit first", { sold: 5, held: 0, lim: 5, fn_remaining: 0 });
  } finally {
    await A.end();
    await B.end();
  }
}

// ── U: sold while unlimited, then given a limit while buyers race ───────────

console.log("\nU: an option sold while unlimited gets a limit of 5 while 4 buyers race it (10 rounds)");
{
  let bad = 0;
  const tallies = { ok: 0, QUANTITY_BELOW_SOLD: 0 };
  for (let round = 0; round < 10; round += 1) {
    const o = await offer("tier", null);
    for (let i = 0; i < 3; i += 1) await capture(admin, await checkout(admin, o, 1));
    const conns = Array.from({ length: 5 }, (_, i) => connect(`U-${i}`));
    const [edit, ...buys] = await Promise.all([
      editQuantity(conns[0], o, 5),
      ...conns.slice(1).map((c) => checkout(c, o, 1).catch((e) => code(e))),
    ]);
    tallies[edit] = (tallies[edit] ?? 0) + 1;
    const s = await stock(admin, o);
    const attempts = buys.filter((b) => typeof b === "object");
    const why = [];
    if (edit === "ok" && (s.lim !== 5 || s.sold + s.held > 5)) why.push("limit set but oversold");
    if (edit !== "ok" && (edit !== "QUANTITY_BELOW_SOLD" || s.lim !== null)) why.push(`edit ${edit}`);
    if (s.held !== attempts.length || s.sold !== 3) why.push("held is not the open checkouts");
    if (buys.some((b) => typeof b !== "object" && b !== "SOLD_OUT")) why.push("unexpected checkout error");
    // Then everyone who got a checkout pays. Each must complete: a checkout the
    // edit allowed to stay open is never parked needs_review for stock.
    const caps = await Promise.all(attempts.map((a, i) => capture(conns[i], a)));
    await Promise.all(conns.map((c) => c.end()));
    const after = await stock(admin, o);
    if (!caps.every((c) => c.status === "completed")) why.push(`captures ${JSON.stringify(caps.map((c) => c.status))}`);
    if (after.review !== 0) why.push("payment sent to review");
    if (after.lim !== null && after.sold > after.lim) why.push("sold past the limit");
    if (why.length > 0) {
      bad += 1;
      console.log(`       U round ${round}: edit ${edit}, ${attempts.length} checkouts: ${why.join("; ")} ${JSON.stringify(after)}`);
    }
  }
  check(bad === 0,
    "U: every round, the limit was either refused or never oversold, and every open checkout then completed (none needs_review)",
    `${bad} bad rounds`);
  console.log(`       (edit outcomes over 10 rounds: ${JSON.stringify(tallies)})`);
}

// ── D: one payment captured twice at once ───────────────────────────────────

console.log("\nD: the same item payment captured on two sessions at once");
{
  const o = await offer("item", 3);
  const a = await checkout(admin, o, 3);
  const results = await Promise.allSettled([capture(connect("D-A"), a), capture(connect("D-B"), a)]);
  const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  check(ok.length >= 1 && ok.every((v) => v.status === "completed"), "D: the capture completes", JSON.stringify(results.map((r) => r.value ?? code(r.reason))));
  const [c] = await admin`select count(*)::int as n from public.contributions where attempt_id = ${a.id}`;
  check(c.n === 1, "D: exactly one contribution", `${c.n}`);
  await reconciles(o, "D", { sold: 3, held: 0 });
}

// ── S: storm ────────────────────────────────────────────────────────────────

console.log("\nS: 6 buyers and an organiser at once, sampled throughout");
for (const kind of ["tier", "item"]) {
  const o = await offer(kind, 8);
  const outcomes = [];
  const edits = [];
  let stop = false;
  let samples = 0;
  const violations = [];

  const observer = (async () => {
    while (!stop) {
      const s = await stock(obs, o);
      samples += 1;
      if (s.lim !== null && s.sold + s.held > s.lim) violations.push(s);
      await sleep(5);
    }
  })();

  const buyers = Array.from({ length: 6 }, (_, b) => {
    const c = connect(`S-buyer-${b}`);
    return (async () => {
      for (let i = 0; i < 8; i += 1) {
        try {
          const a = await checkout(c, o, 1 + ((b + i) % 2));
          // Two of every three are paid; the rest stay held, as abandoned checkouts do.
          if ((b + i) % 3 !== 0) outcomes.push(`capture:${(await capture(c, a)).status}`);
          else outcomes.push("held");
        } catch (e) {
          outcomes.push(code(e));
        }
      }
    })();
  });
  const organiser = (async () => {
    const c = connect("S-organiser");
    for (let i = 0; i < 20; i += 1) {
      const limit = [12, 3, 9, 0, 15, 6, 20, 10][i % 8];
      edits.push(await editQuantity(c, o, limit));
      await sleep(10);
    }
  })();

  await Promise.all([...buyers, organiser]);
  stop = true;
  await observer;

  const t = counts(outcomes);
  const e = counts(edits);
  console.log(`       (${kind}: buyers ${JSON.stringify(t)}; organiser ${JSON.stringify(e)}; ${samples} samples)`);
  check(violations.length === 0, `S ${kind}: in ${samples} samples, sold + held never exceeded the limit`, JSON.stringify(violations[0]));
  check(Object.keys(t).every((k) => ["capture:completed", "held", "SOLD_OUT"].includes(k)),
    `S ${kind}: every buyer outcome was a completed capture, a hold or SOLD_OUT (no needs_review, no error)`, JSON.stringify(t));
  check(Object.keys(e).every((k) => ["ok", "QUANTITY_BELOW_SOLD"].includes(k)) && (e.ok ?? 0) > 0 && (e.QUANTITY_BELOW_SOLD ?? 0) > 0,
    `S ${kind}: every edit was applied or refused below sold + held, and both happened`, JSON.stringify(e));
  const s = await reconciles(o, `S ${kind} final`);
  const [money] = await admin`
    select count(*)::int as contributions,
           (select count(*)::int from public.payment_attempts a where a.collection_id = ${o.collection} and a.status = 'completed') as completed,
           (select count(*)::int from public.payment_attempts a where a.collection_id = ${o.collection} and a.status = 'needs_review') as review
    from public.contributions c where c.collection_id = ${o.collection}`;
  check(money.contributions === money.completed && money.review === 0,
    `S ${kind}: one contribution per completed payment, none sent to review`, JSON.stringify(money));
  check(s.sold === 0 || money.contributions > 0, `S ${kind}: sold units come only from contributions`, JSON.stringify(s));
}

console.log(`\n${passes} passed, ${failures} failed`);
await Promise.allSettled(opened.map((c) => c.end()));
process.exit(failures === 0 ? 0 : 1);
