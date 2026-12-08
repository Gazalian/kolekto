/**
 * notification-worker-runtime.integration.test.ts — M13.2 Phase 7: the REAL worker process.
 *
 * Every other integration file calls the processor and sender functions directly. This one runs the
 * built esbuild bundle of src/index.ts as a child process, connected as the least-privilege role
 * kolekto_itest_worker, and observes it only from outside: through the database, its logs, and
 * Mailpit. So pgmq.read, the visibility timeout, the dead-letter branch, pgmq.delete, runSenderTick,
 * maintenance and the shutdown path all run for real.
 *
 * Isolation (itest-worker.ts, harness): the worker reads the queue and claims deliveries globally, so
 * checkpoint() proves the queue is empty and no open row exists before every test, the child is
 * stopped before afterEach quarantine, and every assertion is by this test's own community.
 *
 * The pause switch: only withSendingEnabled (itest-switch.ts) changes it, on this stack, with the
 * lane's grant, and it restores false in `finally`, then reads it back on a new connection.
 *
 * Faults: database locks are held by the harness and the blocked worker session is detected in
 * pg_stat_activity, never by a fixed sleep. SMTP failures come from a loopback proxy in front of the
 * test Mailpit (itest-smtp-fault-proxy.ts), whose upstream host cannot be anything but 127.0.0.1.
 *
 * On Windows graceful stop is an IPC request that raises the worker's own SIGTERM handler. That
 * proves the handler and the drain, not operating-system signal delivery.
 *
 * Integration lane only: `npm run test:integration --workspace apps/worker -- --worker-runtime`,
 * or `-- --with-smtp` for the full lane. Real wall-clock time: the visibility timeout is a constant.
 */

import { describe, it, before, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import { buildEmailMessage } from "../../src/notification-send-message.ts";
import { emailDedupeKey } from "../../src/notification-eligibility.ts";
import { eventKey } from "../../src/notification-rules.ts";
import { safeErrorJson } from "../../src/worker-safety.ts";

import { connectAsWorkerRole, connectVerified, liveGateDeps, WORKER_DB_ROLE, type ItestSql, type ItestTx } from "../support/itest-db.ts";
import { refuse, Secret } from "../support/itest-environment.ts";
import { createIntegrationGate } from "../support/itest-gate.ts";
import { createCommunityFixture, createFileHarness, HEARTBEAT_SQL, type CommunityFixture } from "../support/itest-isolation.ts";
import { assertNoMessageTo, checkMessageContent, expectedMessageId, findExactMessages, selectExactlyOne, type ExpectedMessage, type MailpitListEntry } from "../support/itest-mailpit.ts";
import { findOwnQueueMessages, readQueueState, waitForOwnQueueMessage, type OwnedQueueMessage } from "../support/itest-queue.ts";
import { seedOwnQueueMessage } from "../support/itest-queue-seed.ts";
import { findClosedLoopbackPort, startFaultProxy, type FaultProxy } from "../support/itest-smtp-fault-proxy.ts";
import { readPauseSwitchIndependently, withSendingEnabled, type SwitchContext } from "../support/itest-switch.ts";
import {
  assertWorkerRole,
  awaitBlockedWorker,
  awaitWorkerSession,
  buildWorkerBundle,
  createEvidenceSink,
  issueWorkerCredential,
  killLeftoverWorkers,
  readWorkerSessions,
  revokeWorkerCredential,
  startWorker,
  WORKER_APP_NAME,
  type EvidenceSink,
  type WorkerBundle,
  type WorkerExit,
  type WorkerHandle,
  type WorkerOptions,
} from "../support/itest-worker.ts";

const gate = createIntegrationGate(liveGateDeps());
const harness = createFileHarness(() => gate.verified(), "worker-runtime");
const { scope } = harness;

const mailpitApi = () => gate.verified().mailpitApi.origin;
const EMAIL_FROM = "noreply@kolekto.test";
const COMMUNITY_NAME = "Worker Runtime Test";

let admin: ItestSql;
let bundle: WorkerBundle;
let credential: Secret;
let evidence: EvidenceSink;
let phoneCounter = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Bounded poll. Returns the first truthy value, or throws with the label and the last value's shape. */
async function until<T>(label: string, read: () => Promise<T | null | false | undefined>, timeoutMs = 30_000, intervalMs = 200): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw refuse("WORKER_TIMEOUT", `Timed out after ${timeoutMs} ms waiting for: ${label}.`);
    await sleep(intervalMs);
  }
}

// ── Worker lifecycle ──────────────────────────────────────────────────────────

const runSecrets = () => [credential, gate.verified().db.password, gate.verified().stackId];

async function assertNoLedgerPurgeEligible(): Promise<void> {
  // Real maintenance purges ledger rows older than 48 h. This phase forbids ledger cleanup, so the
  // worker may run only while no such row exists; purged_this_tick is asserted as 0 as well.
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from public.notification_send_attempts where attempted_at < now() - interval '48 hours'`;
  if (row?.n !== 0) throw refuse("LEDGER_PURGE_ELIGIBLE", `${String(row?.n)} ledger row(s) are older than 48 h; the real worker's maintenance would delete them. Not starting it.`);
}

function normalWorker(extra: Omit<WorkerOptions, "database"> = {}): WorkerOptions {
  return { database: { kind: "verified", password: credential }, ...extra };
}

/** Starts the real worker, proves its target, runs `fn`, and always stops it and stores its scanned log. */
async function withWorker<T>(label: string, options: WorkerOptions, fn: (worker: WorkerHandle) => Promise<T>): Promise<T> {
  await assertNoLedgerPurgeEligible();
  const worker = startWorker(bundle, gate.verified(), options);
  let failed = true;
  try {
    await awaitWorkerSession(admin, worker);
    await worker.waitForOutput(/Kolekto worker: connected/, 15_000);
    const result = await fn(worker);
    failed = false;
    return result;
  } finally {
    if (worker.alive()) {
      if (failed) await worker.kill();
      else {
        const exit = await worker.stop();
        assert.equal(exit.code, 0, `${label}: the worker exits 0 on a graceful stop`);
      }
    }
    evidence.storeWorkerLog(label, worker, runSecrets());
    const remotes = worker.remoteAddresses();
    evidence.reading(`${label} remote addresses`, remotes);
    if (remotes !== null) for (const remote of remotes) assert.equal(remote, "127.0.0.1", `${label}: the worker connected only to loopback`);
    await until("no worker session left", async () => (await readWorkerSessions(admin)).length === 0, 10_000);
    for (const line of worker.linesFor("notification_send_health")) assert.equal(line["purged_this_tick"], 0, "maintenance purged no ledger row");
  }
}

/** Starts a worker that is expected to exit by itself, and returns how it ended. */
async function runUntilExit(label: string, options: WorkerOptions, extraSecrets: readonly Secret[], timeoutMs = 60_000): Promise<{ exit: WorkerExit; output: string }> {
  const worker = startWorker(bundle, gate.verified(), options);
  try {
    const exit = await Promise.race([
      worker.exited(),
      sleep(timeoutMs).then(() => { throw refuse("WORKER_TIMEOUT", `${label}: the worker kept running after an invalid configuration.`); }),
    ]);
    return { exit, output: worker.output() };
  } finally {
    if (worker.alive()) await worker.kill();
    evidence.storeWorkerLog(label, worker, [...runSecrets(), ...extraSecrets]);
  }
}

// ── Domain actions (real RPCs, committed, as the signed-in user) ──────────────

async function asUser<T>(userId: string, fn: (tx: ItestTx) => Promise<T>, db: ItestSql = admin): Promise<T> {
  return (await db.begin(async (raw) => {
    const tx = raw as unknown as ItestTx;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true)`;
    await tx`set local role authenticated`;
    return fn(tx);
  })) as T;
}

function newCommunity(): Promise<CommunityFixture> {
  return createCommunityFixture(admin, harness, { ownerName: "Runtime Owner", communityName: COMMUNITY_NAME, ownerTerm: true });
}

function runScopedPhone(): string {
  phoneCounter += 1;
  return `+23480${String(Number.parseInt(scope.runTag.slice(0, 5), 16) % 10_000).padStart(4, "0")}${String(phoneCounter).padStart(4, "0")}`;
}

interface NewMember {
  readonly memberId: string;
  readonly to: string;
  readonly queued: OwnedQueueMessage;
}

/** app.create_member as the owner: audit row → trigger → queue. Returns the one queued message. */
async function createMember(c: CommunityFixture): Promise<NewMember> {
  const to = scope.address();
  const memberId = await asUser(c.ownerId, async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      select app.create_member(${c.communityId}::uuid, ${`Member ${scope.runTag} ${randomBytes(4).toString("hex")}`}::text, ${runScopedPhone()}::text, ${to}::extensions.citext)::text as id`;
    return row!.id;
  });
  const queued = await waitForOwnQueueMessage(admin, harness.testOwner, c.communityId);
  assert.equal(queued.message["action"], "member.create");
  assert.equal(queued.readCount, 0, "nothing has read the message yet");
  return { memberId, to, queued };
}

/** A second confirmed account, the way sign-up would leave it. */
async function addConfirmedUser(name: string): Promise<{ readonly userId: string; readonly email: string }> {
  const userId = scope.uuid();
  const email = scope.address();
  await admin`insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
    (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email}, now())`;
  await admin`insert into public.users (id, full_name, email) values (${userId}, ${name}, ${email})
    on conflict (id) do update set full_name = excluded.full_name, email = excluded.email`;
  return { userId, email };
}

// ── Reads (read-only, by this test's community) ───────────────────────────────

interface Delivery {
  id: string;
  channel: string;
  status: string;
  error_code: string | null;
  attempt_count: number;
  next_retry_at: string | null;
  retry_in_s: number | null;
  recipient_address: string | null;
  recipient_address_assurance: string | null;
  dedupe_key: string | null;
  provider_message_id: string | null;
  lease_held: boolean;
}

const deliveries = (communityId: string) => admin<Delivery[]>`
  select id::text as id, channel::text as channel, status::text as status, error_code, attempt_count, next_retry_at::text as next_retry_at,
         extract(epoch from next_retry_at - now())::int as retry_in_s, recipient_address, recipient_address_assurance, dedupe_key,
         provider_message_id, (send_lease_token is not null) as lease_held
  from public.notification_deliveries where community_id = ${communityId}::uuid order by created_at, id`;

/** For polls: the row may not exist yet, but there is never more than one. */
async function maybeEmailRow(communityId: string): Promise<Delivery | undefined> {
  const rows = (await deliveries(communityId)).filter((d) => d.channel === "email");
  assert.ok(rows.length <= 1, "at most one email delivery for this community");
  return rows[0];
}

async function emailRow(communityId: string): Promise<Delivery> {
  const rows = (await deliveries(communityId)).filter((d) => d.channel === "email");
  assert.equal(rows.length, 1, "exactly one email delivery for this community");
  return rows[0]!;
}

const events = (communityId: string) => admin<{ id: string; event_type: string; event_key: string; payload: Record<string, unknown> }[]>`
  select id::text as id, event_type, event_key, payload from public.notification_events where community_id = ${communityId}::uuid order by created_at, id`;

async function ledgerRows(communityId: string): Promise<number> {
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from public.notification_send_attempts where community_id = ${communityId}::uuid`;
  return row!.n;
}

async function archiveCount(): Promise<number> {
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from pgmq.a_notification_events`;
  return row!.n;
}

async function senderState(): Promise<{ heartbeat: string | null; lastClaim: string | null; enabled: boolean }> {
  const [row] = await admin<{ heartbeat: string | null; last_claim: string | null; enabled: boolean }[]>`
    select last_heartbeat_at::text as heartbeat, last_claim_at::text as last_claim, email_sending_enabled as enabled from public.notification_sender_state`;
  return { heartbeat: row!.heartbeat, lastClaim: row!.last_claim, enabled: row!.enabled };
}

/** Waits until the worker has committed `ticks` more heartbeats, which means that many full loops. */
async function waitForTicks(ticks: number): Promise<void> {
  let last = (await senderState()).heartbeat;
  for (let i = 0; i < ticks; i += 1) {
    const seen = last;
    last = await until("a sender heartbeat", async () => {
      const current = (await senderState()).heartbeat;
      return current !== seen ? current : null;
    }, 20_000);
  }
}

async function queueRow(msgId: string): Promise<{ read_ct: number; vt_future: boolean } | null> {
  const [row] = await admin<{ read_ct: number; vt_future: boolean }[]>`
    select read_ct, vt > now() as vt_future from pgmq.q_notification_events where msg_id = ${msgId}::bigint`;
  return row ?? null;
}

const queueEmpty = async () => {
  const state = await readQueueState(admin);
  return state.queued === 0 && state.readMessages === 0;
};

// ── Mailpit (read-only GETs; nothing is ever deleted) ─────────────────────────

async function mailpitSearchTo(address: string): Promise<unknown> {
  const res = await fetch(`${mailpitApi()}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`);
  assert.equal(res.status, 200, "Mailpit search answered");
  return res.json();
}

async function assertNoMail(address: string): Promise<void> {
  assertNoMessageTo(await mailpitSearchTo(address), address, scope.runTag);
}

/** The APP_BASE_URL itest-worker.ts gives the child: collection announcements link to it, and render nothing without it. */
const WORKER_APP_BASE_URL = "http://127.0.0.1:3999";

/** Exactly one message matching recipient, subject and Message-ID, with the expected content. */
async function assertDeliveredOnce(delivery: Delivery, to: string, payload: Record<string, unknown>, eventType: string, fragments: readonly string[], appBaseUrl?: string): Promise<MailpitListEntry> {
  const rendered = buildEmailMessage(to, { eventType, payload, ...(appBaseUrl === undefined ? {} : { appBaseUrl }) });
  const expected: ExpectedMessage = { to, subject: rendered.subject, messageId: expectedMessageId(delivery.id), runTag: scope.runTag };
  const entry = await until("exactly one matching Mailpit message", async () => {
    const list = await mailpitSearchTo(to);
    const exact = findExactMessages(list, expected);
    return exact.length > 0 ? selectExactlyOne(list, expected) : null;
  }, 10_000);
  const res = await fetch(`${mailpitApi()}/api/v1/message/${encodeURIComponent(entry.ID)}`);
  assert.equal(res.status, 200, "Mailpit message read answered");
  const full = (await res.json()) as { From?: { Address?: string } };
  assert.equal(full.From?.Address, EMAIL_FROM, "from address");
  checkMessageContent(full, { id: entry.ID, text: fragments, html: fragments });
  return entry;
}

// ── Holding database locks from the harness ───────────────────────────────────

class ReleaseGate extends Error {}

/** Runs `fn` in a transaction left open until release(), which always rolls it back. */
async function holdInTransaction(fn: (tx: ItestTx) => Promise<void>): Promise<{ release: () => Promise<void> }> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  let ready!: () => void;
  let failed!: (error: unknown) => void;
  const isReady = new Promise<void>((resolve, reject) => { ready = resolve; failed = reject; });
  const done = admin
    .begin(async (raw) => {
      await fn(raw as unknown as ItestTx);
      ready();
      await released;
      throw new ReleaseGate();
    })
    .catch((error: unknown) => {
      if (!(error instanceof ReleaseGate)) failed(error);
    });
  await isReady;
  return { release: async () => { release(); await done; } };
}

/** Holds the event row's unique key, uncommitted, so the worker's INSERT waits. Rolled back, so no residue. */
function holdEventKey(c: CommunityFixture, member: NewMember) {
  const key = eventKey("member.create", member.memberId);
  return holdInTransaction(async (tx) => {
    await tx`insert into public.notification_events (community_id, event_type, event_key, actor_type, actor_user_id, object_type, object_id, payload)
      values (${c.communityId}::uuid, 'member.create', ${key}, 'officer', ${c.ownerId}::uuid, 'member', ${member.memberId}::uuid, '{}'::jsonb)`;
  });
}

// ── The pause-switch context ──────────────────────────────────────────────────

const switchContext = (): SwitchContext => ({
  env: gate.verified(),
  sql: admin,
  assertMutexHeld: () => harness.assertMutexHeld(),
  ownsCommunity: (id) => scope.owns(id),
});

/** Every message this file sends passes through here, and the switch is confirmed false afterwards. */
async function whileSendingEnabled<T>(fn: () => Promise<T>): Promise<T> {
  const result = await withSendingEnabled(switchContext(), fn);
  const after = await readPauseSwitchIndependently(gate.verified());
  assert.deepEqual(after, { rows: 1, column: false, fn: false }, "the switch reads false on a new connection");
  return result;
}

async function makeDue(deliveryId: string): Promise<void> {
  await admin`update public.notification_deliveries set next_retry_at = now() - interval '1 minute' where id = ${deliveryId}::uuid`;
}

// ── M13.3 Phase 1: member announcements (accountless member, attested community) ──

interface AnnouncementMember {
  readonly memberId: string;
  readonly to: string;
}

interface Announcement {
  readonly c: CommunityFixture;
  /** The first (in most tests the only) audience member. */
  readonly memberId: string;
  readonly to: string;
  readonly members: readonly AnnouncementMember[];
  readonly collectionId: string;
}

/**
 * Real RPCs, committed, in this test's community: accountless members added with an email address,
 * the community notice attestation, and a published collection (collection.publish → queue).
 *
 * What one member's mailbox should receive, and nothing more:
 *   · the member.create confirmation — essential, transactional, to the member-record address;
 *   · the announcement — bulk, community_operational, to the same address.
 * Publishing also queues the publisher notice (processor notifyPublisher): one transactional email
 * to the owner who published, at the owner's confirmed account address.
 *
 * (Until session 83 this fixture created the member with no address and set it afterwards, on the
 * premise that member.create would then write a skipped confirmation. The worker reads the member when
 * it processes the message, after the address is set, so the confirmation was always pending: the
 * premise was stale. The fixture now adds the member the way an organiser does.)
 *
 * `beforePublish` runs on the draft, as the organiser's pre-publish preview does.
 */
async function publishAnnouncement(memberCount = 1, beforePublish?: (c: CommunityFixture, collectionId: string) => Promise<void>): Promise<Announcement> {
  const c = await newCommunity();
  const members: AnnouncementMember[] = [];
  for (let i = 0; i < memberCount; i += 1) {
    const to = scope.address();
    const memberId = await asUser(c.ownerId, async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        select app.create_member(${c.communityId}::uuid, ${`Member ${scope.runTag} ${randomBytes(4).toString("hex")}`}::text, ${runScopedPhone()}::text, ${to}::extensions.citext)::text as id`;
      return row!.id;
    });
    members.push({ memberId, to });
  }
  await asUser(c.ownerId, (tx) => tx`select app.attest_community_communication_notice(${c.communityId}::uuid, 'community-notice-v1')`);
  const collectionId = scope.uuid();
  await admin`insert into public.collections (id, community_id, slug, name, category, participation_mode, amount_model, fixed_amount_kobo, status, visibility, created_by, audience_mode)
    values (${collectionId}, ${c.communityId}, ${scope.slug()}, 'Runtime Announcement', 'dues', 'managed', 'fixed', 500000, 'draft', 'unlisted', ${c.ownerId}, 'all_members')`;
  if (beforePublish) await beforePublish(c, collectionId);
  await asUser(c.ownerId, (tx) => tx`select app.publish_collection(${collectionId}::uuid, 'draft'::public.collection_status, null, 'all')`);
  return { c, memberId: members[0]!.memberId, to: members[0]!.to, members, collectionId };
}

interface PublishEmailRow extends Delivery {
  category: string | null;
  send_class: string;
  member: string | null;
  user_id: string | null;
  event_id: string;
}

/** Every email row of this community's collection.publish event(s): the announcements and the publisher notice. */
const publishEmailRows = (a: Announcement) => admin<PublishEmailRow[]>`
  select d.id::text as id, d.channel::text as channel, d.status::text as status, d.error_code, d.attempt_count, d.next_retry_at::text as next_retry_at,
         extract(epoch from d.next_retry_at - now())::int as retry_in_s, d.recipient_address, d.recipient_address_assurance, d.dedupe_key,
         d.provider_message_id, (d.send_lease_token is not null) as lease_held, d.communication_category as category,
         d.send_class::text as send_class, d.recipient_member_id::text as member, d.recipient_user_id::text as user_id, e.id::text as event_id
  from public.notification_deliveries d join public.notification_events e on e.id = d.notification_event_id
  where d.community_id = ${a.c.communityId}::uuid and d.channel = 'email' and e.event_type = 'collection.publish'
  order by d.created_at, d.id`;

/** The announcement to one audience member: exactly one row for that member. */
async function announcementRow(a: Announcement, memberId: string = a.memberId): Promise<PublishEmailRow> {
  const rows = (await publishEmailRows(a)).filter((r) => r.member === memberId);
  assert.equal(rows.length, 1, "exactly one announcement email row for this member");
  return rows[0]!;
}

/** The publisher notice: exactly one account-addressed row to the owner who published, with no member. */
async function publisherRow(a: Announcement): Promise<PublishEmailRow> {
  const rows = (await publishEmailRows(a)).filter((r) => r.member === null && r.user_id === a.c.ownerId);
  assert.equal(rows.length, 1, "exactly one publisher notice for this publish");
  return rows[0]!;
}

/** The member.create confirmation to one member: exactly one row, found by its dedupe key. */
async function confirmationRow(a: Announcement, memberId: string = a.memberId): Promise<Delivery> {
  const rows = (await deliveries(a.c.communityId)).filter((d) => d.channel === "email" && d.dedupe_key === emailDedupeKey("member.create", memberId));
  assert.equal(rows.length, 1, "exactly one member.create confirmation for this member");
  return rows[0]!;
}

/** The Message-IDs Mailpit holds for one address: the exact set, so a duplicate or a stray message fails. */
async function messageIdsTo(address: string): Promise<string[]> {
  const list = (await mailpitSearchTo(address)) as { messages?: { MessageID?: string; To?: { Address?: string }[] }[] };
  return (list.messages ?? []).filter((m) => (m.To ?? []).some((r) => r.Address === address)).map((m) => m.MessageID ?? "").sort();
}

/** The attempt ledger for one delivery (the grants app.reserve_email_attempt made), oldest first. */
/** A plain array (not the driver's Result), so it compares deeply against literals. */
async function ledgerFor(deliveryId: string): Promise<{ send_class: string; at_ms: number }[]> {
  return [...await admin<{ send_class: string; at_ms: number }[]>`
    select send_class::text as send_class, (extract(epoch from attempted_at) * 1000)::float8 as at_ms
    from public.notification_send_attempts where delivery_id = ${deliveryId}::uuid order by attempted_at, id`];
}

/**
 * The running (paused) worker processes this test's messages. Proves the whole fan-out: per member,
 * one essential member.create confirmation and one bulk community_operational announcement; one
 * transactional publisher notice to the owner's confirmed address; the publish's rows under one
 * event with no address twice; and nothing else open in the community. Returns the first member's
 * queued announcement row.
 */
async function fanOut(worker: WorkerHandle, a: Announcement): Promise<PublishEmailRow> {
  await until("the collection.publish fan-out", async () => worker.linesFor("notification_event_processed").some((l) => l["action"] === "collection.publish"));
  await until("the queue to empty", queueEmpty);
  const line = worker.linesFor("notification_event_processed").find((l) => l["action"] === "collection.publish");
  // The processor's email summary counts the audience evaluation only; the publisher notice is separate.
  assert.deepEqual(line?.["email"], { kind: "collection", pending: a.members.length, skipped: 0 }, "one pending announcement row per audience member");

  const rows = await publishEmailRows(a);
  assert.equal(new Set(rows.map((r) => r.event_id)).size, 1, "one collection.publish event");
  for (const m of a.members) {
    const row = await announcementRow(a, m.memberId);
    assert.deepEqual(
      [row.status, row.recipient_address, row.category, row.send_class, row.attempt_count, row.user_id],
      ["pending", m.to, "community_operational", "bulk", 0, null],
      "the member's announcement: pending, to the member-record address, bulk community_operational",
    );
  }
  const notice = await publisherRow(a);
  assert.deepEqual(
    [notice.status, notice.recipient_address, notice.recipient_address_assurance, notice.category, notice.send_class, notice.attempt_count],
    ["pending", a.c.ownerEmail, "verified_account", null, "transactional", 0],
    "the publisher notice: pending, to the owner's confirmed account address, transactional, no member category",
  );
  assert.equal(rows.length, a.members.length + 1, "the announcements and the publisher notice, and no other row");
  const addresses = rows.map((r) => r.recipient_address!.toLowerCase());
  assert.equal(new Set(addresses).size, addresses.length, "no address is queued twice for one publish");

  const confirmations: string[] = [];
  for (const m of a.members) {
    const row = await confirmationRow(a, m.memberId);
    const [extra] = await admin<{ category: string | null; send_class: string }[]>`
      select communication_category as category, send_class::text as send_class from public.notification_deliveries where id = ${row.id}::uuid`;
    assert.deepEqual(
      [row.status, row.recipient_address, row.recipient_address_assurance, extra?.category, extra?.send_class, row.attempt_count],
      ["pending", m.to, "unverified_supplied", "essential", "transactional", 0],
      "the member's confirmation: pending, essential, transactional, to the member-record address",
    );
    confirmations.push(row.id);
  }

  const open = (await deliveries(a.c.communityId)).filter((d) => d.channel === "email" && (d.status === "pending" || d.status === "sending"));
  assert.deepEqual(open.map((d) => d.id).sort(), [...rows.map((r) => r.id), ...confirmations].sort(), "the publish's rows and the confirmations are the community's only open email rows");
  evidence.reading("M13.3 fan-out", { rows: rows.map((r) => ({ id: r.id, member: r.member !== null, sendClass: r.send_class, category: r.category })), confirmations, processed: line });
  return announcementRow(a);
}

/** The original collection.publish audit message, read before any worker consumes it, for replays. */
async function publishQueueMessage(a: Announcement): Promise<OwnedQueueMessage> {
  const own = (await findOwnQueueMessages(admin, harness.testOwner, [a.c.communityId])).filter((m) => m.message["action"] === "collection.publish");
  assert.equal(own.length, 1, "one collection.publish message queued");
  assert.equal(own[0]!.readCount, 0, "nothing has read it yet");
  return own[0]!;
}

/**
 * Two-connection tests claim by hand with the unscoped app.claim_next_notification_delivery, which
 * takes the oldest due row. The member's confirmation is older than the announcement, and the
 * publisher notice shares the announcement's transaction timestamp (uuid order decides). Both are
 * moved out of the claim's reach (a future next_retry_at, which the claim respects) so the claim is
 * deterministic; `untouched` proves the test never acted on either.
 */
async function deferOtherRows(a: Announcement): Promise<{ untouched: () => Promise<void> }> {
  const others = [await publisherRow(a), await confirmationRow(a)].map((r) => ({ id: r.id, to: r.recipient_address }));
  for (const o of others) await admin`update public.notification_deliveries set next_retry_at = now() + interval '1 hour' where id = ${o.id}::uuid`;
  return {
    untouched: async () => {
      const rows = await deliveries(a.c.communityId);
      for (const o of others) {
        const now = rows.find((d) => d.id === o.id)!;
        assert.deepEqual([now.status, now.attempt_count, now.recipient_address, now.lease_held], ["pending", 0, o.to, false], "a deferred row was not claimed");
        assert.deepEqual(await ledgerFor(o.id), [], "and has no ledger row");
      }
    },
  };
}

/** The organiser records the member's own request to stop community email (the R2 writer; exclusive advisory lock). */
function recordOptOut(a: Announcement, db: ItestSql = admin): Promise<unknown> {
  return asUser(a.c.ownerId, (tx) => tx`select app.record_member_communication_opt_out_on_request(${a.memberId}::uuid, 'community_operational', 'email', 'phone')`, db);
}

async function choiceRows(memberId: string): Promise<number> {
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from public.member_communication_choices where member_id = ${memberId}::uuid`;
  return row!.n;
}

async function backendPid(db: ItestSql): Promise<number> {
  const [row] = await db<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return row!.pid;
}

/** Advisory locks held or awaited by one backend, from pg_locks (read on the harness connection). */
async function advisoryLocks(pid: number): Promise<{ key: string; mode: string; granted: boolean }[]> {
  // A plain array: C1 compares it deeply against [] (the driver's Result is an Array subclass).
  return [...await admin<{ key: string; mode: string; granted: boolean }[]>`
    select concat_ws(':', classid, objid, objsubid) as key, mode, granted
    from pg_locks where pid = ${pid} and locktype = 'advisory' order by key, mode`];
}

/** A promise the test resolves itself: deterministic hand-off between the two connections. */
function signal<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

// ══════════════════════════════════════════════════════════════════════════════

describe("M13.2 Phase 7 — the real worker process", () => {
  before(async () => {
    await gate.verify();
    admin = connectVerified(gate.verified(), { max: 6 });
    // A worker from an earlier run keeps a heartbeat fresh for 60 s. Wait it out, bounded. A worker
    // that is really alive keeps it fresh, the wait ends, and the harness refuses below.
    const end = Date.now() + 80_000;
    while (Date.now() < end) {
      const rows = await admin.unsafe<{ fresh: unknown }[]>(HEARTBEAT_SQL);
      if (rows[0]?.fresh !== true) break;
      await sleep(2_000);
    }
    await harness.start();
    await assertWorkerRole(admin);
    assert.equal((await readWorkerSessions(admin)).length, 0, "no worker session exists before the file");
    credential = await issueWorkerCredential(admin);
    bundle = buildWorkerBundle();
    evidence = createEvidenceSink(scope.runTag);
    evidence.reading("bundle", { sha256: bundle.sha256 });
  });

  beforeEach(() => harness.checkpoint());

  afterEach(async () => {
    await killLeftoverWorkers();
    await harness.recoverOwnQueue();
    await harness.quarantineOwn();
  });

  after(async () => {
    try {
      await killLeftoverWorkers();
      if (admin !== undefined) await revokeWorkerCredential(admin);
      await harness.finish();
    } finally {
      await admin?.end({ timeout: 2 }).catch(() => {});
      await gate.postflight();
    }
  });

  // ── Startup, identity, heartbeat, shutdown ──────────────────────────────────

  it("RT-1: starts as the worker role on the verified stack, heartbeats while paused, and stops cleanly", async () => {
    const before = await senderState();
    assert.equal(before.enabled, false);
    const outcome = await withWorker("rt1-startup", normalWorker(), async (worker) => {
      const sessions = await readWorkerSessions(admin);
      assert.ok(sessions.length >= 1);
      for (const s of sessions) assert.equal(s.usename, WORKER_DB_ROLE, "connected as the least-privilege role");
      await waitForTicks(3);
      const during = await senderState();
      assert.notEqual(during.heartbeat, before.heartbeat, "the heartbeat advances");
      assert.equal(during.lastClaim, before.lastClaim, "last_claim_at does not move while paused");
      await until("the send health line", async () => worker.linesFor("notification_send_health").length > 0);
      await until("the event health line", async () => worker.linesFor("notification_event_health").length > 0);
      assert.equal(worker.linesFor("notification_send_health")[0]!["email_sending_enabled"], false);
      const state = worker.linesFor("notification_sender_pause_state");
      assert.deepEqual(state, [{ msg: "notification_sender_pause_state", email_sending_enabled: false, first_reading: true }], "the pause state is explicit in the log");
      const exit = await worker.stop();
      assert.equal(exit.code, 0, "exit code 0");
      assert.match(worker.output(), /Kolekto worker: shutting down\./);
      return { sessions: sessions.length, exit };
    });
    assert.equal((await readWorkerSessions(admin)).length, 0, "no session left behind");
    evidence.reading("RT-1", outcome);
  });

  // ── The three required events, each through the real worker to Mailpit ──────

  it("EV-1: member.create — queue → real worker → pending while OFF → sent once when ON, no restart → replay safe → OFF stops the next one", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const archivedBefore = await archiveCount();

    await withWorker("ev1-member-create", normalWorker(), async (worker) => {
      // ── OFF: processed and acknowledged, but nothing is sent ──────────────
      const pending = await until("the pending email row", async () => (await deliveries(c.communityId)).find((d) => d.channel === "email" && d.status === "pending"));
      await until("the queue to empty", queueEmpty);
      assert.equal(await archiveCount(), archivedBefore, "the message was deleted, not archived");
      assert.deepEqual(worker.linesFor("notification_event_processed").map((l) => [l["msg_id"], l["read_ct"], l["action"]]), [[member.queued.msgId, 1, "member.create"]]);
      assert.equal(pending.recipient_address, member.to);
      assert.equal(pending.recipient_address_assurance, "unverified_supplied");
      assert.equal(pending.dedupe_key, emailDedupeKey("member.create", member.memberId));

      const before = await senderState();
      await waitForTicks(3);
      const stillPending = await emailRow(c.communityId);
      assert.equal(stillPending.status, "pending", "OFF: untouched over 3 ticks");
      assert.equal(stillPending.attempt_count, 0);
      assert.equal(await ledgerRows(c.communityId), 0, "OFF: no reservation");
      assert.equal((await senderState()).lastClaim, before.lastClaim, "OFF: no claim");
      await assertNoMail(member.to);

      // ── ON, same process: exactly one send ────────────────────────────────
      await whileSendingEnabled(async () => {
        const sent = await until("the delivery to be sent", async () => {
          const row = await maybeEmailRow(c.communityId);
          return row?.status === "sent" ? row : null;
        });
        assert.equal(sent.attempt_count, 1);
        assert.equal(sent.provider_message_id, expectedMessageId(sent.id));
        assert.equal(sent.lease_held, false, "lease released");
        const [event] = await events(c.communityId);
        const code = String(event!.payload["member_code"]);
        const mail = await assertDeliveredOnce(sent, member.to, event!.payload, "member.create", [COMMUNITY_NAME, code]);
        evidence.reading("EV-1 sent", { deliveryId: sent.id, messageId: sent.provider_message_id, mailpitId: mail.ID, attempt: sent.attempt_count });
        assert.notEqual((await senderState()).lastClaim, before.lastClaim, "last_claim_at advanced");
        assert.equal(await ledgerRows(c.communityId), 1, "one grant");
        await until("the pause state ON line", async () => worker.linesFor("notification_sender_pause_state").some((l) => l["email_sending_enabled"] === true));

        // ── Replay of the same message, through the real read path, switch still ON ──
        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, member.queued.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await waitForTicks(2);
        assert.equal((await events(c.communityId)).length, 1, "replay: no second event");
        const afterReplay = await deliveries(c.communityId);
        assert.equal(afterReplay.filter((d) => d.channel === "email").length, 1, "replay: no second delivery");
        assert.equal(afterReplay.find((d) => d.channel === "email")!.status, "sent");
        assert.equal(afterReplay.find((d) => d.channel === "email")!.attempt_count, 1);
        assert.equal(await ledgerRows(c.communityId), 1, "replay: no second grant");
        selectExactlyOne(await mailpitSearchTo(member.to), { to: member.to, subject: buildEmailMessage(member.to, { eventType: "member.create", payload: event!.payload }).subject, messageId: expectedMessageId(sent.id), runTag: scope.runTag });
      });

      // ── OFF again: the running worker stops sending ───────────────────────
      await until("the pause state OFF line", async () => worker.linesFor("notification_sender_pause_state").filter((l) => l["email_sending_enabled"] === false).length === 2);
      const second = await createMember(c);
      const secondRow = await until("the second pending row", async () => (await deliveries(c.communityId)).find((d) => d.channel === "email" && d.status === "pending"));
      const claimBefore = (await senderState()).lastClaim;
      await waitForTicks(3);
      assert.equal((await deliveries(c.communityId)).find((d) => d.id === secondRow.id)!.status, "pending", "OFF again: the next delivery waits");
      assert.equal((await senderState()).lastClaim, claimBefore);
      await assertNoMail(second.to);
      evidence.reading("EV-1 paused again", { deliveryId: secondRow.id, status: "pending" });
    });
  });

  it("EV-2: officer_term.end — real RPC → real worker → verified_account email to the term holder, once, replay safe", async () => {
    const c = await newCommunity();
    const officer = await addConfirmedUser("Runtime Officer");
    const termId = scope.uuid();
    await admin`insert into public.officer_terms (id, community_id, user_id, role, actor_name_snapshot, start_reason)
      values (${termId}, ${c.communityId}, ${officer.userId}, 'admin', 'Runtime Officer', 'invited')`;
    await asUser(c.ownerId, (tx) => tx`select app.end_officer_term(${termId}::uuid, 'integration test')`);
    const queued = await waitForOwnQueueMessage(admin, harness.testOwner, c.communityId);
    assert.equal(queued.message["action"], "officer_term.end");
    assert.equal(queued.message["object_id"], termId);

    await withWorker("ev2-officer-term-end", normalWorker(), async (worker) => {
      await whileSendingEnabled(async () => {
        const sent = await until("the officer notice to be sent", async () => {
          const row = (await deliveries(c.communityId)).find((d) => d.channel === "email");
          return row?.status === "sent" ? row : null;
        });
        assert.equal(sent.recipient_address, officer.email);
        assert.equal(sent.recipient_address_assurance, "verified_account");
        assert.equal(sent.attempt_count, 1);
        const [event] = await events(c.communityId);
        assert.equal(event!.event_type, "officer_term.end");
        const mail = await assertDeliveredOnce(sent, officer.email, event!.payload, "officer_term.end", [COMMUNITY_NAME]);
        evidence.reading("EV-2 sent", { deliveryId: sent.id, messageId: sent.provider_message_id, mailpitId: mail.ID });
        await until("the queue to empty", queueEmpty);

        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, queued.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await waitForTicks(2);
        assert.equal((await events(c.communityId)).length, 1, "replay: no second event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 1, "replay: no second delivery");
        assert.equal(await ledgerRows(c.communityId), 1, "replay: no second grant");
        selectExactlyOne(await mailpitSearchTo(officer.email), { to: officer.email, subject: mail.Subject, messageId: expectedMessageId(sent.id), runTag: scope.runTag });
      });
    });
  });

  it("EV-3: officer_invitation.accept — real invitation and acceptance → real worker → email to the new officer, once, replay safe", async () => {
    const c = await newCommunity();
    const invitee = await addConfirmedUser("Runtime Invitee");
    const invitation = await asUser(c.ownerId, async (tx) => {
      const [row] = await tx<{ token: string }[]>`
        select token from app.create_official_invitation(${c.communityId}::uuid, 'Secretary', array['community.view_dashboard']::text[], null, 'Runtime Invitee', null, ${invitee.email}::extensions.citext)`;
      return row!;
    });
    const termId = await asUser(invitee.userId, async (tx) => {
      const [row] = await tx<{ term: string }[]>`select app.accept_officer_invitation(${invitation.token}::text)::text as term`;
      return row!.term;
    });
    const queued = await waitForOwnQueueMessage(admin, harness.testOwner, c.communityId);
    assert.equal(queued.message["action"], "officer_invitation.accept");
    assert.equal(queued.message["object_id"], termId);

    await withWorker("ev3-officer-invitation-accept", normalWorker(), async (worker) => {
      assert.ok(!worker.output().includes(invitation.token), "the invitation token is never logged");
      await whileSendingEnabled(async () => {
        const sent = await until("the officer welcome to be sent", async () => {
          const row = (await deliveries(c.communityId)).find((d) => d.channel === "email");
          return row?.status === "sent" ? row : null;
        });
        assert.equal(sent.recipient_address, invitee.email);
        assert.equal(sent.recipient_address_assurance, "verified_account");
        const [event] = await events(c.communityId);
        assert.equal(event!.event_type, "officer_invitation.accept");
        const mail = await assertDeliveredOnce(sent, invitee.email, event!.payload, "officer_invitation.accept", [COMMUNITY_NAME]);
        evidence.reading("EV-3 sent", { deliveryId: sent.id, messageId: sent.provider_message_id, mailpitId: mail.ID });
        await until("the queue to empty", queueEmpty);

        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, queued.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await waitForTicks(2);
        assert.equal((await events(c.communityId)).length, 1, "replay: no second event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 1, "replay: no second delivery");
        assert.equal(await ledgerRows(c.communityId), 1, "replay: no second grant");
        selectExactlyOne(await mailpitSearchTo(invitee.email), { to: invitee.email, subject: mail.Subject, messageId: expectedMessageId(sent.id), runTag: scope.runTag });
        assert.ok(!worker.output().includes(invitation.token), "the invitation token is never logged");
      });
    });
  });

  it("EV-4: officer.access_changed — the owner changes an official's access → real worker → one in-app notice and one email to that official, naming what changed; a retried save and a replayed message create nothing new", async () => {
    const c = await newCommunity();
    const official = await addConfirmedUser("Runtime Official");
    const termId = scope.uuid();
    await admin`insert into public.officer_terms (id, community_id, user_id, role, title, actor_name_snapshot, start_reason)
      values (${termId}, ${c.communityId}, ${official.userId}, 'official', 'Secretary', 'Runtime Official', 'invited')`;
    await asUser(c.ownerId, (tx) => tx`select app.set_official_access(${termId}::uuid, 'Financial Secretary', array['balance.view', 'member.edit']::text[])`);
    const queued = await waitForOwnQueueMessage(admin, harness.testOwner, c.communityId);
    assert.equal(queued.message["action"], "officer.access_changed");
    // The same save again changes nothing, so nothing more is queued or sent.
    await asUser(c.ownerId, (tx) => tx`select app.set_official_access(${termId}::uuid, 'Financial Secretary', array['member.edit', 'balance.view']::text[])`);

    await withWorker("ev4-officer-access-changed", normalWorker(), async (worker) => {
      await whileSendingEnabled(async () => {
        const sent = await until("the access notice to be sent", async () => {
          const row = (await deliveries(c.communityId)).find((d) => d.channel === "email");
          return row?.status === "sent" ? row : null;
        });
        assert.equal(sent.recipient_address, official.email);
        assert.equal(sent.recipient_address_assurance, "verified_account");
        assert.equal(sent.attempt_count, 1);
        const evs = await events(c.communityId);
        assert.equal(evs.length, 1, "one event for the change; the no-op retry queued nothing");
        assert.equal(evs[0]!.event_type, "officer.access_changed");
        const inApp = await admin<{ recipient_user_id: string }[]>`
          select recipient_user_id::text as recipient_user_id from public.notification_deliveries
          where community_id = ${c.communityId}::uuid and channel = 'in_app'`;
        assert.deepEqual(inApp.map((r) => r.recipient_user_id), [official.userId], "one in-app notice, to the official only");
        const mail = await assertDeliveredOnce(sent, official.email, evs[0]!.payload, "officer.access_changed", [
          COMMUNITY_NAME,
          "View balances and withdrawals",
          "Edit member records",
          "Runtime Owner",
        ], WORKER_APP_BASE_URL);
        evidence.reading("EV-4 sent", { deliveryId: sent.id, messageId: sent.provider_message_id, mailpitId: mail.ID });
        await until("the queue to empty", queueEmpty);

        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, queued.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await waitForTicks(2);
        assert.equal((await events(c.communityId)).length, 1, "replay: no second event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 1, "replay: no second email");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "in_app").length, 1, "replay: no second in-app notice");
        selectExactlyOne(await mailpitSearchTo(official.email), { to: official.email, subject: mail.Subject, messageId: expectedMessageId(sent.id), runTag: scope.runTag });
      });
    });
  });

  it("EV-4b: later access changes to the same official each get their own notice and email; a refused change sends nothing; replaying a later change creates nothing new", async () => {
    const c = await newCommunity();
    const official = await addConfirmedUser("Runtime Official");
    const termId = scope.uuid();
    await admin`insert into public.officer_terms (id, community_id, user_id, role, title, actor_name_snapshot, start_reason)
      values (${termId}, ${c.communityId}, ${official.userId}, 'official', 'Secretary', 'Runtime Official', 'invited')`;
    const emailsSent = async () => (await deliveries(c.communityId)).filter((d) => d.channel === "email" && d.status === "sent");
    const save = (title: string, permissions: string[]) =>
      asUser(c.ownerId, (tx) => tx`select app.set_official_access(${termId}::uuid, ${title}, ${permissions}::text[])`);

    await withWorker("ev4b-repeated-access-changes", normalWorker(), async (worker) => {
      await whileSendingEnabled(async () => {
        // 1. Grant two. 2. Remove one (same official, same term, a later change).
        // 3. Several at once plus a new title: one notice for the one save.
        const saves: [string, string[]][] = [
          ["Secretary", ["balance.view", "member.edit"]],
          ["Secretary", ["balance.view"]],
          ["Treasurer", ["transaction.view", "member.create"]],
        ];
        for (const [i, [title, permissions]] of saves.entries()) {
          await save(title, permissions);
          await until(`notice ${i + 1} to be sent`, async () => ((await emailsSent()).length === i + 1 ? true : null));
        }
        // 4. A refused change (the official may not manage access) sends nothing.
        await assert.rejects(asUser(official.userId, (tx) => tx`select app.set_official_access(${termId}::uuid, 'Owner', array['audit.view']::text[])`));
        await waitForTicks(2);

        const evs = await events(c.communityId);
        assert.equal(evs.length, 3, "three saves that changed something → three events");
        assert.equal(new Set(evs.map((e) => e.event_key)).size, 3, "each event has its own key");
        assert.ok(evs.every((e) => e.event_type === "officer.access_changed"));
        assert.deepEqual(evs.map((e) => [e.payload["granted"] ?? null, e.payload["removed"] ?? null]), [
          ["balance.view,member.edit", null],
          [null, "member.edit"],
          ["member.create,transaction.view", "balance.view"],
        ]);
        assert.equal(evs[2]!.payload["title"], "Treasurer");
        assert.equal(evs[2]!.payload["previous_title"], "Secretary");

        const sent = await emailsSent();
        assert.ok(sent.every((d) => d.recipient_address === official.email), "every email goes to the official");
        const inApp = await admin<{ recipient_user_id: string }[]>`
          select recipient_user_id::text as recipient_user_id from public.notification_deliveries
          where community_id = ${c.communityId}::uuid and channel = 'in_app'`;
        assert.deepEqual(inApp.map((r) => r.recipient_user_id), [official.userId, official.userId, official.userId], "three in-app notices, to the official only");

        await assertDeliveredOnce(sent[0]!, official.email, evs[0]!.payload, "officer.access_changed",
          [COMMUNITY_NAME, "You can now:", "View balances and withdrawals", "Edit member records", "Runtime Owner"], WORKER_APP_BASE_URL);
        const removal = await assertDeliveredOnce(sent[1]!, official.email, evs[1]!.payload, "officer.access_changed",
          [COMMUNITY_NAME, "You can no longer:", "Edit member records", "Runtime Owner"], WORKER_APP_BASE_URL);
        assert.ok(!removal.Subject.includes("removed"), "one permission left: access changed, not removed");
        await assertDeliveredOnce(sent[2]!, official.email, evs[2]!.payload, "officer.access_changed",
          [COMMUNITY_NAME, "Secretary → Treasurer", "View transactions and contributions", "Add, import or invite members", "You can no longer:", "View balances and withdrawals"], WORKER_APP_BASE_URL);
        evidence.reading("EV-4b sent", { emails: sent.map((d) => d.id) });
        await until("the queue to empty", queueEmpty);

        // Replaying the second change's message (built from its audit row, as the trigger builds it) dedupes on the audit id.
        const [audit] = await admin<{ id: string; after_state: Record<string, unknown>; created_at: Date }[]>`
          select id::text as id, after_state, created_at from public.audit_logs
          where community_id = ${c.communityId}::uuid and action = 'officer.access_changed' order by created_at offset 1 limit 1`;
        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, {
          audit_log_id: audit!.id, community_id: c.communityId, action: "officer.access_changed", actor_type: "officer",
          actor_user_id: c.ownerId, actor_name: "Runtime Owner", object_type: "officer_term", object_id: termId,
          after_state: audit!.after_state, created_at: audit!.created_at.toISOString(),
        });
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await waitForTicks(2);
        assert.equal((await events(c.communityId)).length, 3, "replay: no fourth event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 3, "replay: no fourth email");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "in_app").length, 3, "replay: no fourth in-app notice");
        await assertDeliveredOnce(sent[1]!, official.email, evs[1]!.payload, "officer.access_changed", [COMMUNITY_NAME], WORKER_APP_BASE_URL);
      });
    });
  });

  // ── Skips are acknowledged and visible ──────────────────────────────────────

  it("RT-4: messages the processor refuses are acknowledged, create nothing, and leave a log line with a stable reason", async () => {
    const c = await newCommunity();
    const archivedBefore = await archiveCount();
    const base = { community_id: c.communityId, audit_log_id: scope.uuid(), object_id: scope.uuid(), object_type: "member", actor_type: "officer", actor_user_id: c.ownerId, actor_name: "", after_state: null, before_state: null };
    const seeds = {
      invalid_message: await seedOwnQueueMessage(admin, harness.testOwner, { community_id: c.communityId, not: "an audit message" }),
      unwatched_action: await seedOwnQueueMessage(admin, harness.testOwner, { ...base, action: "something.unknown", created_at: new Date().toISOString() }),
      event_too_old: await seedOwnQueueMessage(admin, harness.testOwner, { ...base, action: "member.create", audit_log_id: scope.uuid(), created_at: new Date(Date.now() - 73 * 3_600_000).toISOString() }),
      member_unavailable: await seedOwnQueueMessage(admin, harness.testOwner, { ...base, action: "member.create", audit_log_id: scope.uuid(), created_at: new Date().toISOString() }),
    };
    await withWorker("rt4-skips", normalWorker(), async (worker) => {
      await until("all four skip lines", async () => worker.linesFor("notification_event_skipped").length === 4);
      await until("the queue to empty", queueEmpty);
      const lines = worker.linesFor("notification_event_skipped");
      for (const [reason, msgId] of Object.entries(seeds)) {
        const line = lines.find((l) => l["msg_id"] === msgId);
        assert.equal(line?.["reason"], reason, reason);
      }
      assert.equal(lines.find((l) => l["msg_id"] === seeds.unwatched_action)?.["action"], null, "an unwatched action's free text is not logged");
      assert.equal(await archiveCount(), archivedBefore, "skips are deleted, not dead-lettered");
      assert.equal((await events(c.communityId)).length, 0, "no event");
      assert.equal((await deliveries(c.communityId)).length, 0, "no delivery");
    });
    evidence.reading("RT-4", seeds);
  });

  // Before a163948/6e8227f the worker role was not granted the collection eligibility function or
  // app.evaluate_actor_email, and collection.publish wrote no email row ("collection_unavailable").
  // Both are granted now, so this test proves the grants are really used: the audience evaluation
  // runs (and finds no audience, because the seeded collection id does not exist), and the publisher
  // notice is written from the actor's confirmed account. Nothing is sent: the switch stays OFF.
  it("RT-3: join, publish and unpaid-reminder events go through the role's grants — the join is in-app only, the publish evaluates its audience and writes the publisher notice, the reminder writes nothing — and nothing is sent", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const collectionId = scope.uuid();
    const base = { community_id: c.communityId, actor_user_id: c.ownerId, actor_name: "", after_state: null, before_state: null, created_at: new Date().toISOString() };
    const joined = await seedOwnQueueMessage(admin, harness.testOwner, { ...base, audit_log_id: scope.uuid(), action: "member.join_via_invite", actor_type: "member", object_type: "member", object_id: member.memberId });
    const published = await seedOwnQueueMessage(admin, harness.testOwner, { ...base, audit_log_id: scope.uuid(), action: "collection.publish", actor_type: "officer", object_type: "collection", object_id: collectionId });
    const unpaid = await seedOwnQueueMessage(admin, harness.testOwner, { ...base, audit_log_id: scope.uuid(), action: "collection.remind_unpaid", actor_type: "officer", object_type: "collection", object_id: collectionId });
    await withWorker("rt3-grants", normalWorker(), async (worker) => {
      await until("all messages to be processed", async () => worker.linesFor("notification_event_processed").length === 4);
      await until("the queue to empty", queueEmpty);
      assert.equal(worker.linesFor("notification_event_skipped").length, 0, "nothing was skipped");
      const lines = worker.linesFor("notification_event_processed");
      assert.deepEqual(lines.find((l) => l["msg_id"] === joined)?.["email"], { kind: "no_row" });
      assert.equal(lines.find((l) => l["msg_id"] === joined)?.["deliveries"], 1, "the owner hears of the join, through role_permissions and officer_terms");
      // The eligibility function is executable, so the audience is evaluated (not "collection_unavailable"); the collection does not exist, so no member qualifies.
      assert.deepEqual(lines.find((l) => l["msg_id"] === published)?.["email"], { kind: "collection", pending: 0, skipped: 0 }, "audience evaluated through the granted function: no member row");
      assert.deepEqual(lines.find((l) => l["msg_id"] === unpaid)?.["email"], { kind: "no_row" });
      assert.doesNotMatch(worker.output(), /Failed to process/, "no permission failure on the audience, actor and obligation reads");

      const rows = await deliveries(c.communityId);
      assert.equal(rows.filter((d) => d.channel === "in_app").length, 1, "the join's in-app row");
      const email = rows.filter((d) => d.channel === "email");
      const confirmation = email.filter((d) => d.dedupe_key === emailDedupeKey("member.create", member.memberId));
      assert.equal(confirmation.length, 1, "member.create's confirmation to the member");
      assert.equal(confirmation[0]!.recipient_address, member.to);
      const [notice] = await admin<{ id: string; event_type: string; member: string | null; user_id: string | null; send_class: string; category: string | null }[]>`
        select d.id::text as id, e.event_type, d.recipient_member_id::text as member, d.recipient_user_id::text as user_id, d.send_class::text as send_class, d.communication_category as category
        from public.notification_deliveries d join public.notification_events e on e.id = d.notification_event_id
        where d.community_id = ${c.communityId}::uuid and d.channel = 'email' and e.event_type = 'collection.publish'`;
      const noticeRow = email.find((d) => d.id === notice?.id);
      assert.deepEqual(
        [notice?.member, notice?.user_id, notice?.send_class, notice?.category, noticeRow?.recipient_address, noticeRow?.recipient_address_assurance, noticeRow?.status],
        [null, c.ownerId, "transactional", null, c.ownerEmail, "verified_account", "pending"],
        "the publish wrote only the publisher notice, through app.evaluate_actor_email",
      );
      assert.deepEqual(email.map((d) => d.id).sort(), [confirmation[0]!.id, notice!.id].sort(), "no other email row: the join and the unpaid reminder wrote none");
      await waitForTicks(2);
      assert.equal(await ledgerRows(c.communityId), 0, "switch OFF: no reservation");
      await assertNoMail(member.to);
      await assertNoMail(c.ownerEmail);
    });
  });

  // ── M13.3 Phase 1: member announcements, the send-time recheck, and the withdrawal race ──

  // 20261204100200 opened the bulk class (500/day, 1/s; reviewed migration). Before it, bulk's caps
  // were zero and this test proved "recheck passed" by reaching the L4 deferral. Now an eligible
  // announcement is sent: the proof is that it reaches Mailpit exactly once with no skip code.
  it("M13.3-A: an eligible collection announcement — real worker fan-out → claim → recheck passes → the member's announcement (bulk), the member's confirmation and the publisher notice (transactional) are each sent exactly once, one ledger row each in its own class, one Mailpit message each; a replay of the publish creates nothing new", async () => {
    const a = await publishAnnouncement();
    const original = await publishQueueMessage(a);
    await withWorker("m133-a-eligible", normalWorker(), async (worker) => {
      const queued = await fanOut(worker, a);
      const queuedNotice = await publisherRow(a);
      assert.equal(queued.next_retry_at, null, "not yet reserved");
      assert.equal(queuedNotice.next_retry_at, null, "not yet reserved");
      const claimBefore = (await senderState()).lastClaim;
      await whileSendingEnabled(async () => {
        const [sent, notice, confirmation] = await until("the announcement, the publisher notice and the confirmation to be sent", async () => {
          const r = await announcementRow(a);
          const p = await publisherRow(a);
          const m = await confirmationRow(a);
          return r.status === "sent" && p.status === "sent" && m.status === "sent" ? [r, p, m] as const : null;
        });
        // last_claim_at is stamped once, at the end of the tick that claimed (notification-sender.ts), after each
        // send has committed: the rows can read "sent" a moment before it moves. Wait for it; it must move.
        await until("the claiming tick to stamp last_claim_at", async () => (await senderState()).lastClaim !== claimBefore, 20_000);
        for (const row of [sent, notice, confirmation]) {
          // The recheck runs first in app.reserve_email_attempt; an ineligible row would be skipped with a code.
          assert.equal(row.error_code, null, "not skipped by the send-time recheck");
          assert.equal(row.attempt_count, 1, "one attempt");
          assert.equal(row.provider_message_id, expectedMessageId(row.id));
          assert.equal(row.lease_held, false, "lease released");
        }
        assert.deepEqual((await ledgerFor(sent.id)).map((l) => l.send_class), ["bulk"], "the announcement: one grant, under the bulk caps (20261204100200)");
        assert.deepEqual((await ledgerFor(notice.id)).map((l) => l.send_class), ["transactional"], "the publisher notice: one grant, under the transactional caps");
        assert.deepEqual((await ledgerFor(confirmation.id)).map((l) => l.send_class), ["transactional"], "the confirmation: one grant, under the transactional caps");
        assert.equal(await ledgerRows(a.c.communityId), 3, "no other grant in this community");

        const allEvents = await events(a.c.communityId);
        const publish = allEvents.find((e) => e.event_type === "collection.publish")!;
        const created = allEvents.find((e) => e.event_key === eventKey("member.create", a.memberId))!;
        const fragments = ["Runtime Announcement", COMMUNITY_NAME];
        const mail = await assertDeliveredOnce(sent, a.to, publish.payload, "collection.publish", fragments, WORKER_APP_BASE_URL);
        const noticeMail = await assertDeliveredOnce(notice, a.c.ownerEmail, publish.payload, "collection.publish", fragments, WORKER_APP_BASE_URL);
        const confirmationMail = await assertDeliveredOnce(confirmation, a.to, created.payload, "member.create", [COMMUNITY_NAME, String(created.payload["member_code"])]);
        await waitForTicks(2);
        const later = await publishEmailRows(a);
        assert.deepEqual(later.map((r) => [r.id, r.status, r.attempt_count]).sort(), [[sent.id, "sent", 1], [notice.id, "sent", 1]].sort(), "never re-claimed or re-sent");
        assert.equal(await ledgerRows(a.c.communityId), 3, "still three grants");

        // ── Replay of the original publish message, switch still ON ─────────
        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, original.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await until("the queue to empty", queueEmpty);
        await waitForTicks(2);
        assert.equal((await events(a.c.communityId)).filter((e) => e.event_type === "collection.publish").length, 1, "replay: no second event");
        const afterReplay = await publishEmailRows(a);
        assert.deepEqual(afterReplay.map((r) => [r.id, r.status, r.attempt_count]).sort(), [[sent.id, "sent", 1], [notice.id, "sent", 1]].sort(), "replay: no new announcement or notice, nothing re-sent");
        assert.equal(await ledgerRows(a.c.communityId), 3, "replay: no new grant");
        // Each inbox holds exactly what it should: the member the confirmation and the announcement, the owner the notice.
        assert.deepEqual(await messageIdsTo(a.to), [expectedMessageId(sent.id), expectedMessageId(confirmation.id)].sort(), "the member: one confirmation, one announcement, nothing else");
        assert.deepEqual(await messageIdsTo(a.c.ownerEmail), [expectedMessageId(notice.id)], "the owner: one publisher notice, nothing else");
        evidence.reading("M13.3-A sent", { announcement: sent.id, notice: notice.id, confirmation: confirmation.id, mailpitIds: [mail.ID, noticeMail.ID, confirmationMail.ID], ledger: { bulk: 1, transactional: 2 }, replayed });
      });
      assert.doesNotMatch(worker.output(), /Failed to process/);
    });
  });

  it("M13.3-B: an opt-out recorded after queueing is caught by the send-time recheck under the real worker — the announcement is skipped opted_out, address erased, no ledger row, never in Mailpit; the essential confirmation and the publisher notice are unaffected and sent once", async () => {
    const a = await publishAnnouncement();
    await withWorker("m133-b-opt-out", normalWorker(), async (worker) => {
      await fanOut(worker, a);
      const noticeQueued = await publisherRow(a);
      // The switch is OFF, so the sender claims nothing (RT-1, EV-1): the opt-out lands between queueing and reservation.
      const claimBefore = (await senderState()).lastClaim;
      await recordOptOut(a);
      assert.equal((await senderState()).lastClaim, claimBefore, "nothing was claimed before the opt-out");
      const stillQueued = await announcementRow(a);
      assert.deepEqual([stillQueued.status, stillQueued.recipient_address, stillQueued.attempt_count], ["pending", a.to, 0], "queued before the opt-out, untouched by it");
      await whileSendingEnabled(async () => {
        const skipped = await until("the recheck to skip the announcement", async () => {
          const r = await announcementRow(a);
          return r.status === "skipped" ? r : null;
        });
        await until("the claiming tick to stamp last_claim_at", async () => (await senderState()).lastClaim !== claimBefore, 20_000);
        assert.equal(skipped.error_code, "opted_out", "stable reason");
        assert.equal(skipped.recipient_address, null, "address erased");
        assert.equal(skipped.recipient_address_assurance, null);
        assert.equal(skipped.attempt_count, 0, "attempt undone");
        assert.equal(skipped.lease_held, false, "lease cleared");
        assert.equal(skipped.next_retry_at, null);
        assert.equal(skipped.provider_message_id, null, "no provider message id");
        assert.deepEqual(await ledgerFor(skipped.id), [], "no attempt ledger row for the announcement: the provider was never reached");

        // The opt-out is from community email. The owner's notice is not member communication, and the
        // membership confirmation is essential: both are still sent, once.
        const [notice, confirmation] = await until("the publisher notice and the confirmation to be sent", async () => {
          const p = await publisherRow(a);
          const m = await confirmationRow(a);
          return p.status === "sent" && m.status === "sent" ? [p, m] as const : null;
        });
        assert.equal(notice.id, noticeQueued.id);
        for (const row of [notice, confirmation]) {
          assert.deepEqual([row.error_code, row.attempt_count, row.provider_message_id], [null, 1, expectedMessageId(row.id)], "sent once");
          assert.deepEqual((await ledgerFor(row.id)).map((l) => l.send_class), ["transactional"], "one transactional grant");
        }
        assert.equal(await ledgerRows(a.c.communityId), 2, "the community's only grants are the notice and the confirmation");
        const publish = (await events(a.c.communityId)).find((e) => e.event_type === "collection.publish")!;
        const noticeMail = await assertDeliveredOnce(notice, a.c.ownerEmail, publish.payload, "collection.publish", ["Runtime Announcement", COMMUNITY_NAME], WORKER_APP_BASE_URL);

        await waitForTicks(2);
        assert.equal((await announcementRow(a)).status, "skipped", "terminal: never re-claimed");
        const noticeLater = await publisherRow(a);
        assert.deepEqual([noticeLater.status, noticeLater.attempt_count], ["sent", 1], "the notice is never re-sent");
        assert.equal(await ledgerRows(a.c.communityId), 2, "still two grants");
        assert.deepEqual(await messageIdsTo(a.to), [expectedMessageId(confirmation.id)], "the member received the confirmation and no announcement");
        evidence.reading("M13.3-B skipped", { deliveryId: skipped.id, status: skipped.status, code: skipped.error_code, addressErased: skipped.recipient_address === null, announcementLedger: 0, notice: notice.id, confirmation: confirmation.id, noticeMailpitId: noticeMail.ID });
      });
      assert.deepEqual(await messageIdsTo(a.to), [expectedMessageId((await confirmationRow(a)).id)], "still no announcement to the member");
      assert.doesNotMatch(worker.output(), /Failed to process/);
    });
  });

  it("M13.3-C1 (two connections, Case A): a withdrawal committed while the worker holds the claim but before its recheck is honoured — ineligible / opted_out", async () => {
    const a = await publishAnnouncement();
    await withWorker("m133-c1-fanout", normalWorker(), (worker) => fanOut(worker, a));
    const queued = await announcementRow(a);
    const others = await deferOtherRows(a);
    const workerConn = connectAsWorkerRole(gate.verified(), credential);
    const writer = connectVerified(gate.verified(), { max: 1 });
    const claimed = signal<{ id: string | null; claimed: boolean | null; pid: number }>();
    const proceed = signal<void>();
    let workerTx: Promise<string> | undefined;
    try {
      // Connection A (worker role): BEGIN → claim, then wait for the harness before reserving.
      workerTx = workerConn.begin(async (tx) => {
        const [c] = await tx<{ id: string | null; claimed: boolean | null }[]>`select delivery_id::text as id, claimed from app.claim_next_notification_delivery(300)`;
        const [p] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        claimed.resolve({ id: c?.id ?? null, claimed: c?.claimed ?? null, pid: p!.pid });
        await proceed.promise;
        const [r] = await tx<{ reservation: string }[]>`select reservation from app.reserve_email_attempt(${c!.id}::uuid)`;
        return r!.reservation;
      }) as Promise<string>;
      const claim = await claimed.promise;
      assert.deepEqual([claim.id, claim.claimed], [queued.id, true], "A claimed this test's announcement");
      assert.deepEqual(await advisoryLocks(claim.pid), [], "A holds no advisory lock before its recheck");

      // Connection B (organiser, separate backend): the opt-out commits while A's transaction is open.
      const writerPid = await backendPid(writer);
      assert.notEqual(writerPid, claim.pid, "two independent backends");
      await recordOptOut(a, writer);
      assert.equal(await choiceRows(a.memberId), 1, "B's opt-out is committed before A rechecks");

      proceed.resolve();
      const reservation = await workerTx;
      assert.equal(reservation, "ineligible", "A's recheck saw the committed withdrawal");
      const row = await announcementRow(a);
      assert.deepEqual(
        [row.status, row.error_code, row.recipient_address, row.attempt_count, row.lease_held],
        ["skipped", "opted_out", null, 0, false],
        "skipped opted_out, address erased, attempt undone, lease cleared",
      );
      assert.deepEqual(await ledgerFor(queued.id), [], "no ledger row");
      await others.untouched();
      assert.equal(await ledgerRows(a.c.communityId), 0, "no grant in this community");
      await assertNoMail(a.to);
      evidence.reading("M13.3-C1", { workerPid: claim.pid, writerPid, reservation, status: row.status, code: row.error_code });
    } finally {
      proceed.resolve();
      await workerTx?.catch(() => {});
      await workerConn.end({ timeout: 2 }).catch(() => {});
      await writer.end({ timeout: 2 }).catch(() => {});
    }
  });

  // 20261204100200 opened the bulk class. Before it, A's reservation passed the recheck and then hit
  // the zero bulk cap (provider_daily_limited), which deferred the row. Now A is granted: the residual
  // window is a granted attempt, with its ledger row, for an address whose withdrawal commits a moment
  // later. The test then settles that attempt the way a transient provider failure would (retry), and
  // proves the retry's reservation honours the withdrawal. No message is sent: no worker runs here.
  it("M13.3-C2 (two connections, Case B): the worker's recheck holds the shared lock first; the withdrawal waits on it and commits after the worker — the residual window (one granted attempt), then the next reservation honours it", async () => {
    const a = await publishAnnouncement();
    await withWorker("m133-c2-fanout", normalWorker(), (worker) => fanOut(worker, a));
    const queued = await announcementRow(a);
    const others = await deferOtherRows(a);
    const workerConn = connectAsWorkerRole(gate.verified(), credential);
    const writer = connectVerified(gate.verified(), { max: 1 });
    const reserved = signal<{ id: string | null; leaseToken: string | null; reservation: string | null; pid: number }>();
    const proceed = signal<void>();
    let workerTx: Promise<unknown> | undefined;
    let writerDone: Promise<unknown> | undefined;
    try {
      // Connection A (worker role): BEGIN → claim → reserve (recheck takes the shared advisory locks) → wait, uncommitted.
      workerTx = workerConn.begin(async (tx) => {
        const [c] = await tx<{ id: string | null; lease_token: string | null }[]>`select delivery_id::text as id, lease_token from app.claim_next_notification_delivery(300)`;
        const [r] = await tx<{ reservation: string }[]>`select reservation from app.reserve_email_attempt(${c!.id}::uuid)`;
        const [p] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
        reserved.resolve({ id: c?.id ?? null, leaseToken: c?.lease_token ?? null, reservation: r?.reservation ?? null, pid: p!.pid });
        await proceed.promise;
      });
      const r = await reserved.promise;
      assert.equal(r.id, queued.id, "A claimed this test's announcement");
      assert.equal(r.reservation, "granted", "eligible at A's snapshot: passed the recheck and every bulk limit");
      const held = await advisoryLocks(r.pid);
      assert.ok(held.some((l) => l.mode === "ShareLock" && l.granted), "A holds a shared advisory lock");

      // Connection B (organiser, separate backend): the opt-out's exclusive lock must wait for A.
      const writerPid = await backendPid(writer);
      assert.notEqual(writerPid, r.pid, "two independent backends");
      let writerSettled = false;
      writerDone = recordOptOut(a, writer).then(() => { writerSettled = true; });
      // Deterministic: the server reports B's lock request as not granted, on the same key A holds shared.
      const waiting = await until("B to wait on the advisory lock", async () => {
        const rows = (await advisoryLocks(writerPid)).filter((l) => !l.granted);
        return rows.length > 0 ? rows : null;
      }, 8_000, 50);
      assert.equal(waiting[0]!.mode, "ExclusiveLock", "B requests the exclusive lock");
      assert.ok(held.some((l) => l.key === waiting[0]!.key), "B waits on a key A holds shared");
      assert.equal(writerSettled, false, "B has not completed while A is open");
      assert.equal(await choiceRows(a.memberId), 0, "no committed opt-out while A is open");

      proceed.resolve();
      await workerTx; // A commits
      await writerDone; // B proceeds and commits
      assert.equal(writerSettled, true);
      assert.equal(await choiceRows(a.memberId), 1, "B committed after A");
      const afterA = await announcementRow(a);
      assert.deepEqual(
        [afterA.status, afterA.error_code, afterA.recipient_address, afterA.attempt_count, afterA.lease_held],
        ["sending", null, a.to, 1, true],
        "A's outcome reflects its snapshot: granted, claimed, address kept — the residual window",
      );
      assert.deepEqual((await ledgerFor(queued.id)).map((l) => l.send_class), ["bulk"], "one bulk grant, recorded under A's snapshot");

      // A's attempt fails transiently (as a provider 4xx would): back to pending, the attempt stays consumed.
      const [settled] = await workerConn<{ settled: boolean; reason: string | null }[]>`
        select settled, reason from app.resolve_notification_claim(${queued.id}::uuid, ${r.leaseToken}, 'retry', 'provider_rejected_transient', null, now())`;
      assert.equal(settled?.settled, true, "A's lease settles the attempt as a retry");
      const retrying = await announcementRow(a);
      assert.deepEqual([retrying.status, retrying.recipient_address, retrying.attempt_count, retrying.lease_held], ["pending", a.to, 1, false]);

      // The next reservation sees the now-committed withdrawal.
      await makeDue(queued.id);
      const next = await workerConn.begin(async (tx) => {
        const [c] = await tx<{ id: string | null }[]>`select delivery_id::text as id from app.claim_next_notification_delivery(300)`;
        const [x] = await tx<{ reservation: string }[]>`select reservation from app.reserve_email_attempt(${c!.id}::uuid)`;
        return { id: c?.id ?? null, reservation: x?.reservation ?? null };
      });
      assert.deepEqual(next, { id: queued.id, reservation: "ineligible" });
      const final = await announcementRow(a);
      assert.deepEqual(
        [final.status, final.error_code, final.recipient_address, final.attempt_count, final.lease_held],
        ["skipped", "opted_out", null, 1, false],
        "skipped opted_out, address erased; only A's attempt counted",
      );
      assert.deepEqual((await ledgerFor(queued.id)).map((l) => l.send_class), ["bulk"], "no second grant: the retry never reached the limits");
      await others.untouched();
      assert.equal(await ledgerRows(a.c.communityId), 1, "the community's only grant is A's");
      await assertNoMail(a.to);
      evidence.reading("M13.3-C2", { workerPid: r.pid, writerPid, firstReservation: r.reservation, waitingMode: waiting[0]!.mode, afterWorkerCommit: afterA.status, nextReservation: next.reservation, final: `${final.status}:${final.error_code}` });
    } finally {
      proceed.resolve();
      await workerTx?.catch(() => {});
      await writerDone?.catch(() => {});
      await workerConn.end({ timeout: 2 }).catch(() => {});
      await writer.end({ timeout: 2 }).catch(() => {});
    }
  });

  // End to end through the real worker and Mailpit, under the bulk limits 20261204100200 opened:
  // L5 is one bulk grant per second, class-wide, so the second member's announcement is deferred
  // (provider_rate_limited) and granted at least a second after the first. The transactional
  // publisher notice is a different class and is not held back by it.
  it("M13.3-D: one publish to two members — the organiser's preview count is what is queued; each member and the publisher get exactly one message; bulk grants are at least 1 s apart (L5); a replay creates no duplicate", async () => {
    type Preview = { audience_total: number; email_eligible: number; skipped_opted_out: number; community_notice_attested: boolean };
    let preview: Preview | undefined;
    const a = await publishAnnouncement(2, async (c, collectionId) => {
      [preview] = await asUser(c.ownerId, (tx) => tx<Preview[]>`
        select audience_total, email_eligible, skipped_opted_out, community_notice_attested
        from app.preview_collection_announcement_recipients(${collectionId}::uuid, 'announcement')`);
    });
    assert.ok(preview !== undefined);
    assert.deepEqual([preview.email_eligible, preview.skipped_opted_out, preview.community_notice_attested], [2, 0, true], "the organiser is told two members will be emailed");
    const original = await publishQueueMessage(a);

    await withWorker("m133-d-two-members", normalWorker(), async (worker) => {
      await fanOut(worker, a);
      const queued = await publishEmailRows(a);
      const announcementIds = a.members.map((m) => queued.find((r) => r.member === m.memberId)!.id);
      const noticeId = (await publisherRow(a)).id;
      const confirmationIds = await Promise.all(a.members.map(async (m) => (await confirmationRow(a, m.memberId)).id));
      assert.equal(announcementIds.length, preview!.email_eligible, "queued exactly what the preview counted");

      await whileSendingEnabled(async () => {
        const sent = await until("every row of the publish, and the confirmations, to be sent", async () => {
          const now = await publishEmailRows(a);
          const confirmationsSent = (await deliveries(a.c.communityId)).filter((d) => confirmationIds.includes(d.id) && d.status === "sent").length === confirmationIds.length;
          return confirmationsSent && now.every((r) => r.status === "sent") ? now : null;
        });
        for (const row of sent) {
          assert.deepEqual([row.error_code, row.attempt_count, row.provider_message_id, row.lease_held], [null, 1, expectedMessageId(row.id), false], "sent once, on one counted attempt");
        }
        const bulk = (await Promise.all(announcementIds.map((id) => ledgerFor(id))));
        for (const l of bulk) assert.deepEqual(l.map((x) => x.send_class), ["bulk"], "one bulk grant per member");
        const [first, second] = bulk.map((l) => l[0]!.at_ms).sort((x, y) => x - y);
        assert.ok(second! - first! >= 1_000, `L5: the second bulk grant waited for the first's 1 s window (${Math.round(second! - first!)} ms apart)`);
        assert.deepEqual((await ledgerFor(noticeId)).map((x) => x.send_class), ["transactional"]);
        for (const id of confirmationIds) assert.deepEqual((await ledgerFor(id)).map((x) => x.send_class), ["transactional"], "one transactional grant per confirmation");
        assert.equal(await ledgerRows(a.c.communityId), 5, "five grants: per member a confirmation and an announcement, and the notice");

        const [event] = await admin<{ payload: Record<string, unknown> }[]>`
          select e.payload from public.notification_events e
          where e.community_id = ${a.c.communityId}::uuid and e.event_type = 'collection.publish'`;
        const fragments = ["Runtime Announcement", COMMUNITY_NAME];
        const byId = new Map(sent.map((r) => [r.id, r]));
        const mails: string[] = [];
        for (const [i, m] of a.members.entries()) mails.push((await assertDeliveredOnce(byId.get(announcementIds[i]!)!, m.to, event!.payload, "collection.publish", fragments, WORKER_APP_BASE_URL)).ID);
        mails.push((await assertDeliveredOnce(byId.get(noticeId)!, a.c.ownerEmail, event!.payload, "collection.publish", fragments, WORKER_APP_BASE_URL)).ID);

        // ── Replay of the original publish message ──────────────────────────
        const replayed = await seedOwnQueueMessage(admin, harness.testOwner, original.message);
        await until("the replay to be acknowledged", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === replayed));
        await until("the queue to empty", queueEmpty);
        await waitForTicks(2);
        assert.equal((await events(a.c.communityId)).filter((e) => e.event_type === "collection.publish").length, 1, "replay: no second event");
        const after = await publishEmailRows(a);
        assert.deepEqual(after.map((r) => [r.id, r.status, r.attempt_count]).sort(), sent.map((r) => [r.id, "sent", 1]).sort(), "replay: no new row, nothing re-sent");
        assert.equal(await ledgerRows(a.c.communityId), 5, "replay: no new grant");
        // Exactly one delivery per intended message, and nothing else, in every inbox.
        for (const [i, m] of a.members.entries()) {
          assert.deepEqual(await messageIdsTo(m.to), [expectedMessageId(announcementIds[i]!), expectedMessageId(confirmationIds[i]!)].sort(), "the member: one confirmation, one announcement");
        }
        assert.deepEqual(await messageIdsTo(a.c.ownerEmail), [expectedMessageId(noticeId)], "the owner: one publisher notice");
        evidence.reading("M13.3-D", { preview, announcements: announcementIds, notice: noticeId, bulkGapMs: Math.round(second! - first!), mailpitIds: mails, replayed });
      });
      assert.doesNotMatch(worker.output(), /Failed to process/);
    });
  });

  // ── The pause-switch helper itself ──────────────────────────────────────────

  it("PS-RESTORE: the switch is restored and read back false when the code inside the window throws", async () => {
    class Boom extends Error {}
    await assert.rejects(
      withSendingEnabled(switchContext(), async () => {
        assert.deepEqual(await readPauseSwitchIndependently(gate.verified()), { rows: 1, column: true, fn: true }, "really on inside the window");
        throw new Boom();
      }),
      Boom,
    );
    const after = await readPauseSwitchIndependently(gate.verified());
    assert.deepEqual(after, { rows: 1, column: false, fn: false }, "restored");
    evidence.reading("PS-RESTORE", after);
  });

  // ── Recovery ────────────────────────────────────────────────────────────────

  // Phase 8 changed this test. Before F-14 a held lock stalled the loop indefinitely. A lock held past the
  // limit is now covered by F14-LOCK; what this keeps proving is that a shorter one just waits, harmlessly.
  it("RC-LOCK: a lock released inside the limit only delays the worker: it completes on the first read, with no failure and no restart", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const lock = await holdEventKey(c, member);
    let released = false;
    try {
      await withWorker("rc-lock-release", normalWorker(), async (worker) => {
        const blocked = await awaitBlockedWorker(admin, /notification_events/);
        assert.equal(blocked.usename, WORKER_DB_ROLE);
        assert.equal((await queueRow(member.queued.msgId))?.read_ct, 1, "first read returns read_ct 1");
        assert.equal((await events(c.communityId)).length, 0, "nothing committed");
        await sleep(2_000);
        assert.ok(worker.alive());
        assert.doesNotMatch(worker.output(), /Failed to process/, "still inside the 5 s limit");
        await lock.release();
        released = true;
        await until("the message to be processed", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === member.queued.msgId));
        await until("the queue to empty", queueEmpty);
        await waitForTicks(1);
        assert.equal((await events(c.communityId)).length, 1);
        assert.equal((await emailRow(c.communityId)).status, "pending");
        assert.equal(worker.linesFor("notification_event_processed")[0]!["read_ct"], 1, "completed on the first read, with no restart");
      });
    } finally {
      if (!released) await lock.release();
    }
  });

  it("RT-6: a stop request during blocked processing lets the in-flight message finish, then exits 0", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const lock = await holdEventKey(c, member);
    let released = false;
    try {
      await withWorker("rt6-drain", normalWorker(), async (worker) => {
        await awaitBlockedWorker(admin, /notification_events/);
        const stopping = worker.stop(30_000);
        await sleep(1_500);
        assert.ok(worker.alive(), "the worker waits for the in-flight statement");
        await lock.release();
        released = true;
        const exit = await stopping;
        assert.equal(exit.code, 0);
        assert.match(worker.output(), /shutting down/);
        assert.ok(worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === member.queued.msgId), "the in-flight message completed and was acknowledged");
      });
      assert.ok(await queueEmpty());
      assert.equal((await events(c.communityId)).length, 1);
    } finally {
      if (!released) await lock.release();
    }
  });

  it("RC-1: a worker killed during processing loses nothing; the message reappears only after the visibility timeout, with read_ct 2, and completes once", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const lock = await holdEventKey(c, member);
    let released = false;
    try {
      await withWorker("rc1-killed", normalWorker(), async (worker) => {
        await awaitBlockedWorker(admin, /notification_events/);
        const exit = await worker.kill();
        assert.notEqual(exit.code, 0, "a forced kill");
        // Its server session stays blocked until the lock goes, then sees the client gone and rolls back.
        await lock.release();
        released = true;
      });
      const after = await queueRow(member.queued.msgId);
      assert.deepEqual(after, { read_ct: 1, vt_future: true }, "still queued, hidden by the visibility timeout");
      assert.equal((await events(c.communityId)).length, 0, "nothing was committed");

      await withWorker("rc1-restarted", normalWorker(), async (worker) => {
        // Not re-read while the timeout holds.
        await waitForTicks(1);
        const during = await queueRow(member.queued.msgId);
        if (during?.vt_future === true) assert.equal(during.read_ct, 1, "not re-read before the visibility timeout");
        await until("the redelivered message to be processed", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === member.queued.msgId), 45_000);
        assert.equal(worker.linesFor("notification_event_processed")[0]!["read_ct"], 2, "redelivered with read_ct 2");
        await until("the queue to empty", queueEmpty);
        assert.equal((await events(c.communityId)).length, 1, "one event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 1, "one delivery");
      });
    } finally {
      if (!released) await lock.release();
    }
  });

  it("RC-2: if the acknowledgement fails after processing committed, the worker survives and the replay creates nothing new", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const processing = await holdEventKey(c, member);
    let processingReleased = false;
    let ack: { release: () => Promise<void> } | null = null;
    try {
      await withWorker("rc2-ack-failure", normalWorker(), async (worker) => {
        await awaitBlockedWorker(admin, /notification_events/);
        ack = await holdInTransaction(async (tx) => {
          await tx`select msg_id from pgmq.q_notification_events where msg_id = ${member.queued.msgId}::bigint for update`;
        });
        await processing.release();
        processingReleased = true;
        const blocked = await awaitBlockedWorker(admin, /delete/);
        assert.equal((await events(c.communityId)).length, 1, "processing committed before the acknowledgement");
        const [terminated] = await admin<{ ok: boolean }[]>`
          select pg_terminate_backend(pid) as ok from pg_stat_activity
          where pid = ${blocked.pid} and application_name = ${WORKER_APP_NAME} and usename = ${WORKER_DB_ROLE}`;
        assert.equal(terminated?.ok, true, "terminated exactly the worker's own session");
        await until("the acknowledgement failure", async () => worker.linesFor("notification_event_ack_failed").some((l) => l["msg_id"] === member.queued.msgId && l["read_ct"] === 1), 10_000);
        assert.doesNotMatch(worker.output(), /Failed to process/, "Phase 8: not reported as a processing failure");
        await ack.release();
        ack = null;
        assert.ok(worker.alive(), "the worker survives");
        // Phase 8: a marked message only retries the delete. If the mark lost to the held lock, it is processed again, idempotently.
        await until("the redelivered message to be acknowledged", async () => [...worker.linesFor("notification_event_processed"), ...worker.linesFor("notification_event_ack_recovered")].some((l) => l["msg_id"] === member.queued.msgId && l["read_ct"] === 2), 45_000);
        await until("the queue to empty", queueEmpty);
        assert.equal((await events(c.communityId)).length, 1, "replay: one event");
        assert.equal((await deliveries(c.communityId)).filter((d) => d.channel === "email").length, 1, "replay: one delivery");
      });
    } finally {
      if (!processingReleased) await processing.release();
      if (ack !== null) await (ack as { release: () => Promise<void> }).release();
    }
  });

  it("RC-5: a poison message is tried exactly 5 times, archived at read_ct 6 with no sensitive text logged, and a healthy message is unaffected", async () => {
    const c = await newCommunity();
    const healthy = await createMember(c);
    const objectId = scope.uuid();
    // The invalid actor type fails the enum cast, and Postgres quotes it in its error message.
    // It is shaped like an address so the log check would catch it if the message were ever printed.
    const sentinel = `p@${scope.runTag.slice(0, 6)}.test`;
    const poison = await seedOwnQueueMessage(admin, harness.testOwner, {
      audit_log_id: scope.uuid(), community_id: c.communityId, action: "collection.publish", actor_type: sentinel, actor_user_id: null, actor_name: "",
      object_type: "collection", object_id: objectId, after_state: null, before_state: null, created_at: new Date().toISOString(),
    });
    const sampled = new Set<number>();
    await withWorker("rc5-poison", normalWorker(), async (worker) => {
      await until("the healthy message to be processed", async () => worker.linesFor("notification_event_processed").some((l) => l["msg_id"] === healthy.queued.msgId));
      await until("the poison message to be dead-lettered", async () => {
        const row = await queueRow(poison);
        if (row !== null) sampled.add(row.read_ct);
        return row === null;
      }, 240_000, 500);
      const output = worker.output();
      const attempts = [...output.matchAll(new RegExp(`Failed to process message ${poison} \\(read_ct=(\\d+)\\): (.*)`, "g"))];
      assert.deepEqual(attempts.map((m) => Number(m[1])), [1, 2, 3, 4, 5], "exactly five processing attempts");
      for (const attempt of attempts) assert.equal((JSON.parse(attempt[2]!) as { code?: string }).code, "22P02", "the SQLSTATE is logged");
      assert.equal([...output.matchAll(new RegExp(`Dead-lettering message ${poison}: read_ct=6`, "g"))].length, 1, "one dead-letter line");
      assert.ok(!output.includes(sentinel), "the value Postgres quoted in its error is not in the log");

      const [archived] = await admin<{ read_ct: number; archived: boolean }[]>`
        select read_ct, archived_at is not null as archived from pgmq.a_notification_events where msg_id = ${poison}::bigint`;
      assert.deepEqual(archived, { read_ct: 6, archived: true }, "archived at read_ct 6");
      const [poisonEvents] = await admin<{ n: number }[]>`select count(*)::int as n from public.notification_events where object_id = ${objectId}::uuid`;
      assert.equal(poisonEvents?.n, 0, "the poison message created nothing");
      assert.equal((await emailRow(c.communityId)).status, "pending", "the healthy message's delivery is intact");
      await until("the event health line to count the dead letter", async () => worker.linesFor("notification_event_health").some((l) => l["dead_lettered_total"] === 1 && l["failed_total"] === 5), 70_000);
      assert.ok(worker.alive());
      evidence.reading("RC-5", { poison, sampledReadCounts: [...sampled].sort(), archived });
    });
  });

  // ── SMTP failures, through the real worker, via the loopback fault proxy ────

  async function withProxy<T>(initial: Parameters<typeof startFaultProxy>[1], fn: (proxy: FaultProxy) => Promise<T>): Promise<T> {
    const proxy = await startFaultProxy(gate.verified(), initial);
    try {
      return await fn(proxy);
    } finally {
      await proxy.close();
    }
  }

  it("SM-RETRY: a temporary rejection schedules a retry about 5 minutes out, then a retry succeeds with the same Message-ID, once", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    await withProxy({ kind: "reject", verb: "RCPT", code: 451 }, async (proxy) => {
      await whileSendingEnabled(() => withWorker("sm-retry", normalWorker({ smtpPort: proxy.port }), async () => {
        const row = await until("the transient failure", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.attempt_count === 1 && r.status === "pending" && r.error_code === "provider_rejected_transient" ? r : null;
        });
        assert.ok(row.retry_in_s !== null && row.retry_in_s >= 230 && row.retry_in_s <= 370, `5 minutes ±20% (got ${String(row.retry_in_s)} s)`);
        await waitForTicks(2);
        assert.equal(proxy.connections().length, 1, "no early retry");
        await assertNoMail(member.to);

        proxy.setScript({ kind: "pass" });
        await makeDue(row.id);
        const sent = await until("the retry to succeed", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.status === "sent" ? r : null;
        });
        assert.equal(sent.attempt_count, 2, "second attempt");
        assert.equal(sent.provider_message_id, expectedMessageId(row.id), "same Message-ID");
        const [event] = await events(c.communityId);
        const mail = await assertDeliveredOnce(sent, member.to, event!.payload, "member.create", [COMMUNITY_NAME]);
        assert.equal(await ledgerRows(c.communityId), 2, "two grants");
        evidence.reading("SM-RETRY", { deliveryId: row.id, retryInS: row.retry_in_s, attempts: sent.attempt_count, mailpitId: mail.ID, proxy: proxy.connections() });
      }));
    });
  });

  it("SM-EXHAUST: an unreachable provider backs off about 5 then about 30 minutes, then ends dead/retries_exhausted after 3 attempts", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    const closedPort = await findClosedLoopbackPort();
    await whileSendingEnabled(() => withWorker("sm-exhaust", normalWorker({ smtpPort: closedPort }), async () => {
      const first = await until("attempt 1", async () => {
        const r = await maybeEmailRow(c.communityId);
        return r?.attempt_count === 1 && r.status === "pending" ? r : null;
      });
      assert.equal(first.error_code, "provider_unreachable");
      assert.ok(first.retry_in_s !== null && first.retry_in_s >= 230 && first.retry_in_s <= 370, `about 5 minutes (got ${String(first.retry_in_s)} s)`);
      await makeDue(first.id);
      const second = await until("attempt 2", async () => {
        const r = await maybeEmailRow(c.communityId);
        return r?.attempt_count === 2 && r.status === "pending" ? r : null;
      });
      assert.ok(second.retry_in_s !== null && second.retry_in_s >= 1400 && second.retry_in_s <= 2170, `about 30 minutes (got ${String(second.retry_in_s)} s)`);
      await makeDue(second.id);
      const dead = await until("the terminal state", async () => {
        const r = await maybeEmailRow(c.communityId);
        return r?.status === "dead" ? r : null;
      });
      assert.equal(dead.error_code, "retries_exhausted");
      assert.equal(dead.attempt_count, 3);
      await assertNoMail(member.to);
      evidence.reading("SM-EXHAUST", { deliveryId: dead.id, firstRetryInS: first.retry_in_s, secondRetryInS: second.retry_in_s, final: dead.error_code });
    }));
  });

  it("SM-PERM: a permanent rejection is dead on the first attempt and never retried", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    await withProxy({ kind: "reject", verb: "RCPT", code: 550 }, async (proxy) => {
      await whileSendingEnabled(() => withWorker("sm-perm", normalWorker({ smtpPort: proxy.port }), async () => {
        const dead = await until("the permanent failure", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.status === "dead" ? r : null;
        });
        assert.equal(dead.error_code, "provider_rejected_permanent");
        assert.equal(dead.attempt_count, 1);
        await waitForTicks(2);
        assert.equal(proxy.connections().length, 1, "one call, no retry");
        await assertNoMail(member.to);
        evidence.reading("SM-PERM", { deliveryId: dead.id, proxy: proxy.connections() });
      }));
    });
  });

  it("SM-AMBIG: delivered but the client never hears: dead/outcome_unknown, never retried, and Mailpit holds exactly one copy", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    await withProxy({ kind: "deliver-then-drop" }, async (proxy) => {
      await whileSendingEnabled(() => withWorker("sm-ambiguous", normalWorker({ smtpPort: proxy.port }), async () => {
        const dead = await until("the ambiguous outcome", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.status === "dead" ? r : null;
        });
        assert.equal(dead.error_code, "outcome_unknown");
        assert.equal(dead.attempt_count, 1);
        await waitForTicks(2);
        assert.equal(proxy.connections().length, 1, "never retried");
        assert.equal(proxy.connections()[0]!.outcome, "delivered-then-dropped");
        const [event] = await events(c.communityId);
        const mail = await assertDeliveredOnce(dead, member.to, event!.payload, "member.create", [COMMUNITY_NAME]);
        evidence.reading("SM-AMBIG", { deliveryId: dead.id, mailpitId: mail.ID, proxy: proxy.connections() });
      }));
    });
  });

  it("SM-TIMEOUT: no reply after the body ends dead/outcome_unknown, and nothing reached Mailpit", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    await withProxy({ kind: "hold-after-data" }, async (proxy) => {
      await whileSendingEnabled(() => withWorker("sm-timeout", normalWorker({ smtpPort: proxy.port }), async () => {
        const dead = await until("the timeout", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.status === "dead" ? r : null;
        }, 30_000);
        assert.equal(dead.error_code, "outcome_unknown");
        await assertNoMail(member.to);
        evidence.reading("SM-TIMEOUT", { deliveryId: dead.id, proxy: proxy.connections() });
      }));
    });
  });

  it("RC-SEND: a worker killed in the middle of a send never re-sends: the next worker's maintenance records dead/outcome_unknown", async () => {
    const c = await newCommunity();
    const member = await createMember(c);
    await withProxy({ kind: "hold-after-data" }, async (proxy) => {
      let deliveryId = "";
      await whileSendingEnabled(() => withWorker("rc-send-killed", normalWorker({ smtpPort: proxy.port }), async (worker) => {
        await until("the proxy to see the message body start", async () => proxy.connections()[0]?.verbs.includes("DATA"), 15_000, 50);
        const exit = await worker.kill();
        assert.notEqual(exit.code, 0);
        const row = await emailRow(c.communityId);
        assert.equal(row.status, "sending", "left in sending by the crash");
        assert.equal(row.lease_held, true);
        deliveryId = row.id;
      }));
      // Lease lapse is simulated on this test's own row, as the sender file does; 300 s is a constant.
      await admin`update public.notification_deliveries set send_lease_expires_at = now() - interval '1 second' where id = ${deliveryId}::uuid`;
      await withWorker("rc-send-recovered", normalWorker(), async (worker) => {
        const dead = await until("maintenance to resolve the row", async () => {
          const r = await maybeEmailRow(c.communityId);
          return r?.status === "dead" ? r : null;
        });
        assert.equal(dead.error_code, "outcome_unknown");
        assert.equal(dead.attempt_count, 1, "no second attempt");
        await until("the health line to count it", async () => worker.linesFor("notification_send_health").some((l) => l["resolved_ambiguous_this_tick"] === 1));
        await assertNoMail(member.to);
        evidence.reading("RC-SEND", { deliveryId, final: dead.error_code });
      });
    });
  });

  // ── Invalid configuration fails safely ──────────────────────────────────────

  it("CFG: every invalid database configuration exits non-zero, quickly, without printing the credential", async () => {
    const sentinelPassword = new Secret(`itestsentinel${randomBytes(12).toString("hex")}`);

    const unset = await runUntilExit("cfg-unset", { database: { kind: "unset" } }, []);
    assert.equal(unset.exit.code, 1, "unset URL");
    assert.match(unset.output, /worker_environment_refused.*ENV_MISSING/);

    const malformed = await runUntilExit("cfg-malformed", { database: { kind: "malformed-url", password: sentinelPassword } }, [sentinelPassword]);
    assert.equal(malformed.exit.code, 1, "malformed URL");
    assert.match(malformed.output, /worker_environment_refused.*ENV_DB_URL_MALFORMED/);

    const closedPort = await findClosedLoopbackPort();
    const closed = await runUntilExit("cfg-closed-port", { database: { kind: "closed-port", port: closedPort, password: sentinelPassword } }, [sentinelPassword]);
    assert.equal(closed.exit.code, 1, "closed port");
    assert.match(closed.output, /database unavailable after 5 attempt/);
    assert.doesNotMatch(closed.output, /connected\. Polling/, "never claims to be connected");

    const started = Date.now();
    const wrong = await runUntilExit("cfg-wrong-password", { database: { kind: "wrong-password", password: sentinelPassword } }, [sentinelPassword]);
    assert.equal(wrong.exit.code, 1, "wrong password");
    assert.match(wrong.output, /28P01/);
    assert.match(wrong.output, /database unavailable after 1 attempt/, "no retry on a credential failure");
    assert.ok(Date.now() - started < 15_000, "exits promptly");
    evidence.reading("CFG", { unset: unset.exit, malformed: malformed.exit, closed: closed.exit, wrong: wrong.exit });
  });

  it("CFG-REVOKED: a credential revoked while running ends the process instead of polling forever", async () => {
    try {
      await assertNoLedgerPurgeEligible();
      const worker = startWorker(bundle, gate.verified(), normalWorker());
      await awaitWorkerSession(admin, worker);
      await worker.waitForOutput(/Kolekto worker: connected/, 15_000);
      await revokeWorkerCredential(admin);
      await admin`select pg_terminate_backend(pid) from pg_stat_activity where application_name = ${WORKER_APP_NAME} and usename = ${WORKER_DB_ROLE}`;
      const exit = await Promise.race([
        worker.exited(),
        sleep(60_000).then(() => { throw refuse("WORKER_TIMEOUT", "The worker kept polling with a revoked credential."); }),
      ]);
      evidence.storeWorkerLog("cfg-revoked", worker, runSecrets());
      assert.equal(exit.code, 1, "non-zero exit");
      // The terminate above can land on a poll in flight (CONNECTION_CLOSED, transient) before the reconnect
      // meets the revoked credential (28P01, fatal): the worker must stop at the first refused login.
      const pollErrors = [...worker.output().matchAll(/Queue poll error: (\{[^\n]*\})/g)].map((m) => (JSON.parse(m[1]!) as { code?: string }).code);
      assert.equal(pollErrors.at(-1), "28P01", "it stops at the first refused login");
      assert.ok(pollErrors.length <= 2 && pollErrors.slice(0, -1).every((c) => c === "CONNECTION_CLOSED"), `nothing but the terminated poll before it (${pollErrors.join(", ")})`);
      assert.match(worker.output(), new RegExp(`giving up after ${pollErrors.length} consecutive queue poll failure`));
      evidence.reading("CFG-REVOKED", { exit });
    } finally {
      credential = await issueWorkerCredential(admin);
    }
  });

  it("CFG-SENDER: a refused sender configuration keeps the event stage working and sends nothing (finding F-4 recorded)", async () => {
    const c = await newCommunity();
    const seeded = await seedOwnQueueMessage(admin, harness.testOwner, { community_id: c.communityId, not: "an audit message" });
    const before = (await senderState()).heartbeat;
    await withWorker("cfg-sender-refused", normalWorker({ provider: "unsupported" }), async (worker) => {
      await worker.waitForOutput(/Email sender NOT started/, 10_000);
      await until("the event stage to acknowledge the message", async () => worker.linesFor("notification_event_skipped").some((l) => l["msg_id"] === seeded));
      await sleep(5_000);
      assert.equal((await senderState()).heartbeat, before, "no send stage, no heartbeat (F-4: it never retries)");
      assert.doesNotMatch(worker.output(), /acme/, "the refused value is not echoed");
    });
  });

  // ── Least privilege ─────────────────────────────────────────────────────────

  it("LP-3: the worker role is refused everything outside its grants, and holds only the listed tables", async () => {
    const Q = "pg" + "mq";
    const DEL = "del" + "ete";
    const worker = connectAsWorkerRole(gate.verified(), credential);
    const results: { readonly statement: string; readonly code: string }[] = [];
    class Rollback extends Error {}
    const denied = async (statement: string, codes: readonly string[] = ["42501"]) => {
      let code = "ALLOWED";
      try {
        await worker.begin(async (tx) => {
          await tx.unsafe(statement);
          throw new Rollback();
        });
      } catch (error) {
        if (!(error instanceof Rollback)) code = String((error as { code?: unknown }).code);
      }
      results.push({ statement, code });
      assert.ok(codes.includes(code), `${statement} → ${code}`);
    };
    try {
      await denied(`select app.set_email_` + `sending_enabled(true)`);
      await denied(`select ${Q}.send('notification_events', '{}'::jsonb)`);
      await denied(`select ${Q}.purge_queue('notification_events')`);
      await denied(`select ${Q}.drop_queue('notification_events')`);
      await denied(`select * from ${Q}.a_notification_events limit 1`);
      await denied(`select * from ${Q}.meta limit 1`);
      await denied(`insert into ${Q}.q_notification_events (message) values ('{}')`);
      // A worker credential cannot rewrite a waiting message or falsify its age (R-3).
      await denied(`update ${Q}.q_notification_events set message = '{}'::jsonb`);
      await denied(`update ${Q}.q_notification_events set enqueued_at = now()`);
      // msg_id is GENERATED ALWAYS, so Postgres can refuse this before it reaches the privilege check.
      await denied(`update ${Q}.q_notification_events set msg_id = msg_id`, ["42501", "428C9"]);
      await denied(`${DEL} from ${Q}.a_notification_events`);
      await denied("select * from public.audit_logs limit 1");
      await denied("select * from public.users limit 1");
      await denied("select * from auth.users limit 1");
      await denied("select * from public.notification_send_attempts limit 1");
      await denied("select * from public.notification_sender_state limit 1");
      await denied("select email from public.members limit 1");
      await denied("select phone_e164 from public.members limit 1");
      await denied("select * from public.members limit 1");
      await denied("update public.notification_deliveries set status = 'dead'");
      await denied(`${DEL} from public.notification_deliveries`);
      await denied("update public.notification_events set payload = '{}'::jsonb");
      await denied(`${DEL} from public.notification_events`);
      await denied("update public.members set full_name = 'x'");
      await denied("create table public.itest_should_not_exist (id int)");
      await denied("create table app.itest_should_not_exist (id int)");
      await denied("set role postgres");
      await denied("set role service_role");
      await denied(`alter role ${WORKER_DB_ROLE} bypassrls`);
      await denied("select app.create_member('00000000-0000-0000-0000-000000000000'::uuid, 'x', '+2348000000000', null)");

      // Nothing outside this exact list can be read or written, whatever future tables do.
      const reachable = await worker.unsafe<{ t: string }[]>(
        "select n.nspname || '.' || c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
          `where c.relkind in ('r','p','v','m') and n.nspname not in ('pg_catalog','information_schema') ` +
          "and has_schema_privilege(current_user, n.oid, 'USAGE') " +
          "and (has_any_column_privilege(current_user, c.oid, 'SELECT,INSERT,UPDATE,REFERENCES') or has_table_privilege(current_user, c.oid, 'DELETE,TRUNCATE,TRIGGER')) order by 1",
      );
      evidence.reading("LP-3 reachable relations, all", reachable.map((r) => r.t));
      // The extensions schema holds only extension-owned views, and the id default needs its gen_random_bytes.
      // The other half of R-3: what the worker really needs is still permitted. Rolled back, and matching no row.
      for (const column of ["vt", "read_ct", "headers"]) {
        await worker.begin(async (tx) => {
          await tx.unsafe(`update ${Q}.q_notification_events set ${column} = ${column} where msg_id = -1`);
          throw new Rollback();
        }).catch((error: unknown) => {
          if (!(error instanceof Rollback)) throw error;
        });
      }
      const exposed = reachable.map((r) => r.t).filter((t) => !t.startsWith("extensions."));
      assert.deepEqual(exposed, [
        // Phase 8: net._http_response and net.http_request_queue are gone from this list (F-13, itest:net-lockdown).
        `${Q}.a_notification_events`,
        `${Q}.q_notification_events`,
        "public.collections",
        "public.communities",
        "public.members",
        "public.notification_deliveries",
        "public.notification_events",
        "public.obligations",
        "public.officer_terms",
        "public.role_permissions",
      ]);
      const [identity] = await worker.unsafe<{ who: string; bypass: boolean; superuser: string }[]>(
        "select current_user::text as who, (select rolbypassrls from pg_roles where rolname = current_user) as bypass, current_setting('is_superuser') as superuser",
      );
      assert.deepEqual(identity, { who: WORKER_DB_ROLE, bypass: false, superuser: "off" });
      evidence.reading("LP-3 denied", results);
    } finally {
      await worker.end({ timeout: 2 }).catch(() => {});
    }
  });

  it("F-2: a real constraint failure's raw error carries a recipient address; the log summary does not", async () => {
    const c = await newCommunity();
    const address = scope.address();
    let raw: unknown;
    try {
      await admin.begin(async (tx) => {
        await tx`insert into public.notification_events (id, community_id, event_type, event_key, actor_type, actor_user_id, object_type, object_id, payload)
          values (${c.ownerId}::uuid, ${c.communityId}::uuid, 'member.create', ${scope.eventKey()}, 'officer', ${c.ownerId}::uuid, 'member', ${c.ownerId}::uuid, '{}'::jsonb)`;
        // A sendable email row with no assurance breaks the table's check constraint.
        await tx`insert into public.notification_deliveries (notification_event_id, community_id, channel, status, recipient_address)
          values (${c.ownerId}::uuid, ${c.communityId}::uuid, 'email', 'pending', ${address})`;
      });
    } catch (error) {
      raw = error;
    }
    assert.ok(raw !== undefined, "the insert must fail");
    assert.ok(JSON.stringify(raw, Object.getOwnPropertyNames(raw)).includes(address), "the raw error really does hold the address");
    const line = safeErrorJson(raw);
    assert.ok(!line.includes(address), "the summary does not");
    assert.ok(!line.includes("Failing row"), "and neither does it hold the row detail");
    evidence.reading("F-2", { summary: JSON.parse(line) as unknown });
  });
});
