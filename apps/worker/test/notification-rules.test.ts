import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  admission,
  buildPayload,
  eventKey,
  isImportedMember,
  isWatchedAction,
  MAX_EVENT_AGE_MS,
  narrowRequester,
  parseAuditMessage,
  parseChangedFields,
  recipientPlan,
  redactEmails,
  WATCHED_ACTIONS,
  type AuditMessage,
} from "../src/notification-rules.ts";

const COMMUNITY = "a2000000-0000-4000-8000-00000000000a";
const OBJECT = "a4000000-0000-4000-8000-000000000001";
const AUDIT = "a6000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-10-09T12:00:00Z");

function raw(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    audit_log_id: AUDIT,
    community_id: COMMUNITY,
    action: "member.create",
    actor_type: "officer",
    actor_user_id: "a1000000-0000-4000-8000-000000000001",
    actor_name: "Ada Officer",
    object_type: "member",
    object_id: OBJECT,
    after_state: { full_name: "Chidi", member_code: "K/0001" },
    created_at: "2026-10-09T11:59:00Z",
    ...patch,
  };
}

function msg(patch: Record<string, unknown> = {}): AuditMessage {
  const r = parseAuditMessage(raw(patch));
  assert.ok(r.ok, "fixture message should parse");
  return r.message;
}

describe("the watched actions", () => {
  it("are exactly the twenty approved ones (M13.3: + remind, remind_unpaid, publish_remind_unpaid, announce_update; 20261116: + four payment events; 20261207: + two second-approver changes; 20261209: + three access changes; 20261212: + three ownership hand-over events)", () => {
    assert.deepEqual(
      [...WATCHED_ACTIONS].sort(),
      [
        "collection.announce_update",
        "collection.publish",
        "collection.publish_remind_unpaid",
        "collection.remind",
        "collection.remind_unpaid",
        "member.approve_join",
        "member.create",
        "member.join_via_invite",
        "member.reject_join",
        "officer_invitation.accept",
        "officer_term.end",
        "payment.initialized",
        "payment.captured",
        "payment.needs_review",
        "payment.failed",
        "withdrawal_approver.designated",
        "withdrawal_approver.change_approved",
        "officer.access_changed",
        "officer.grant_permission",
        "officer.revoke_permission",
        "ownership.succession_requested",
        "ownership.transferred",
        "ownership.succession_declined",
      ].sort(),
    );
  });

  it("collection.announce_update is watched (trigger change in 20261109100100)", () => {
    assert.equal(isWatchedAction("collection.announce_update"), true);
  });

  it("do not include restore, archive or update, which must never notify", () => {
    for (const a of ["member.restore", "member.archive", "member.update", "member.edit"]) assert.equal(isWatchedAction(a), false, a);
  });

  it("event keys are action:object_id for most actions, action:audit_log_id for reminders", () => {
    // Default (object-keyed) for publish, member and officer actions: one event per object.
    assert.equal(eventKey("member.create", OBJECT), `member.create:${OBJECT}`);
    assert.equal(eventKey("collection.publish", OBJECT), `collection.publish:${OBJECT}`);

    // Reminders fire many times for the same collection — key them on the audit log
    // id so a redelivered message still dedupes (same audit_log_id) but a later
    // reminder gets its own event rather than being swallowed by the ON CONFLICT.
    const AUDIT = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    assert.equal(eventKey("collection.remind", OBJECT, AUDIT), `collection.remind:${AUDIT}`);
    assert.equal(eventKey("collection.remind_unpaid", OBJECT, AUDIT), `collection.remind_unpaid:${AUDIT}`);
    // Without an audit_log_id, remind falls back to the object key (defensive — the
    // processor always has one in practice).
    assert.equal(eventKey("collection.remind", OBJECT), `collection.remind:${OBJECT}`);
    // An update announcement fires once per organiser click, like a reminder.
    assert.equal(eventKey("collection.announce_update", OBJECT, AUDIT), `collection.announce_update:${AUDIT}`);
  });
});

describe("parseAuditMessage: a queued message is untrusted input", () => {
  it("accepts a well-formed message", () => {
    assert.equal(parseAuditMessage(raw()).ok, true);
  });

  it("rejects, without throwing, everything that is not a usable message", () => {
    const bad: unknown[] = [
      null,
      undefined,
      "a string",
      42,
      [],
      {},
      raw({ audit_log_id: "not-a-uuid" }),
      raw({ community_id: null }),
      raw({ community_id: "x".repeat(500) }),
      raw({ object_id: 7 }),
      raw({ action: undefined }),
      raw({ created_at: "yesterday-ish" }),
      raw({ created_at: null }),
    ];
    for (const b of bad) assert.deepEqual(parseAuditMessage(b), { ok: false, reason: "invalid_message" }, JSON.stringify(b));
  });

  it("copies out only the fields it uses", () => {
    const r = parseAuditMessage(raw({ phone_e164: "+2348000000000", whatever: { nested: true } }));
    assert.ok(r.ok);
    assert.deepEqual(Object.keys(r.message).sort(), [
      "action", "actor_name", "actor_type", "actor_user_id", "after_state", "audit_log_id", "before_state",
      "community_id", "created_at", "object_id", "object_type",
    ]);
  });

  it("treats a non-object after_state or before_state as absent", () => {
    const r = parseAuditMessage(raw({ after_state: "text", before_state: ["x"] }));
    assert.ok(r.ok);
    assert.equal(r.message.after_state, null);
    assert.equal(r.message.before_state, null);
  });

  it("drops an actor_user_id that is not a uuid", () => {
    const r = parseAuditMessage(raw({ actor_user_id: "robert'); drop table" }));
    assert.ok(r.ok);
    assert.equal(r.message.actor_user_id, null);
  });
});

describe("admission", () => {
  it("admits each watched action from a person actor", () => {
    for (const action of WATCHED_ACTIONS) {
      const actor = action === "member.join_via_invite" ? "member" : "officer";
      assert.deepEqual(admission(msg({ action, actor_type: actor }), NOW), { process: true }, action);
    }
  });

  it("ignores an unwatched action", () => {
    assert.deepEqual(admission(msg({ action: "member.restore" }), NOW), { process: false, reason: "unwatched_action" });
  });

  it("ignores a system, contributor or staff actor on every membership action", () => {
    for (const action of ["member.create", "member.approve_join", "member.reject_join", "member.join_via_invite"]) {
      for (const actor of ["system", "contributor", "staff"]) {
        assert.deepEqual(admission(msg({ action, actor_type: actor }), NOW), { process: false, reason: "not_a_person_action" }, `${action}/${actor}`);
      }
    }
  });

  it("but a system actor on collection.publish or an officer-access change is still admitted", () => {
    for (const action of ["collection.publish", "officer_term.end", "officer_invitation.accept"]) {
      assert.deepEqual(admission(msg({ action, actor_type: "system" }), NOW), { process: true }, action);
    }
  });

  it("drops a message older than 72 hours, and keeps one just inside it", () => {
    const old = new Date(NOW - MAX_EVENT_AGE_MS - 1000).toISOString();
    const fresh = new Date(NOW - MAX_EVENT_AGE_MS + 60_000).toISOString();
    assert.deepEqual(admission(msg({ created_at: old }), NOW), { process: false, reason: "event_too_old" });
    assert.deepEqual(admission(msg({ created_at: fresh }), NOW), { process: true });
  });
});

describe("isImportedMember", () => {
  it("refuses an imported or migrated member and accepts an ordinary one", () => {
    assert.equal(isImportedMember({ is_imported: true, joined_via: "manual" }), true);
    assert.equal(isImportedMember({ is_imported: false, joined_via: "import" }), true);
    assert.equal(isImportedMember({ is_imported: false, joined_via: "migration" }), true);
    assert.equal(isImportedMember({ is_imported: false, joined_via: "manual" }), false);
    assert.equal(isImportedMember({ is_imported: null, joined_via: "invite_link" }), false);
    assert.equal(isImportedMember({}), false);
  });
});

describe("recipientPlan", () => {
  it("tells the right in-app audience for each action", () => {
    assert.deepEqual(recipientPlan("collection.publish"), { kind: "collection_audience" });
    // Publish-time "unpaid" targeting stays off; organiser reminders name
    // their members through a reminder batch (20261117100500).
    assert.deepEqual(recipientPlan("collection.publish_remind_unpaid"), { kind: "payment_status_unavailable" });
    assert.deepEqual(recipientPlan("collection.remind"), { kind: "collection_audience" });
    assert.deepEqual(recipientPlan("collection.remind_unpaid"), { kind: "payment_reminder_batch" });
    assert.deepEqual(recipientPlan("collection.announce_update"), { kind: "collection_audience" });
    assert.deepEqual(recipientPlan("member.create"), { kind: "member_self" });
    assert.deepEqual(recipientPlan("member.approve_join"), { kind: "member_self" });
    assert.deepEqual(recipientPlan("officer_invitation.accept"), { kind: "officer_term_holder" });
    assert.deepEqual(recipientPlan("officer_term.end"), { kind: "officer_term_holder" });
  });

  it("R1: an invite joiner is never a recipient; the officers who admit members are", () => {
    assert.deepEqual(recipientPlan("member.join_via_invite"), { kind: "officers_with_permission", permission: "invite.approve" });
  });

  it("a rejected requester has no in-app recipient (they have no account)", () => {
    assert.deepEqual(recipientPlan("member.reject_join"), { kind: "nobody" });
  });

  it("an unknown action has nobody", () => {
    assert.deepEqual(recipientPlan("something.else"), { kind: "nobody" });
  });
});

describe("narrowRequester", () => {
  it("returns exactly three fields and drops everything else, even if it arrived", () => {
    const n = narrowRequester({
      full_name: "Requester", joined_via: "invite_link", email: "r@example.com",
      phone_e164: "+2348099990001", attributes: { matric: "KW/1" }, reason: "officer note", member_code: "K/1", id: "x",
    });
    assert.deepEqual(n, { full_name: "Requester", joined_via: "invite_link", email: "r@example.com" });
    assert.deepEqual(Object.keys(n).sort(), ["email", "full_name", "joined_via"]);
  });

  it("believes an address only if the requester typed it themselves", () => {
    assert.equal(narrowRequester({ full_name: "A", joined_via: "manual", email: "officer.typed@example.com" }).email, null);
    assert.equal(narrowRequester({ full_name: "A", joined_via: null, email: "x@example.com" }).email, null);
  });

  it("clamps lengths and tolerates garbage", () => {
    assert.equal(narrowRequester({ full_name: "x".repeat(500), joined_via: "invite_link" }).full_name?.length, 120);
    assert.equal(narrowRequester({ joined_via: "invite_link", email: "a".repeat(400) + "@example.com" }).email?.length, 254);
    for (const g of [null, undefined, "text", 5, [], [1, 2]]) {
      assert.deepEqual(narrowRequester(g), { full_name: null, joined_via: null, email: null });
    }
  });
});

describe("buildPayload: names, codes and slugs only", () => {
  const facts = {
    communitySlug: "kwasu", communityName: "KWASU Alumni", memberName: "Chidi Okafor", memberCode: "K/0001",
    collectionName: "Dues", collectionSlug: "dues", officerRole: "admin", endReason: "removed",
  };

  const KEYS: Record<string, string[]> = {
    "collection.publish": ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"],
    // M13.3: the three other collection-level actions carry the same shape as publish.
    "collection.publish_remind_unpaid": ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"],
    "collection.remind": ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"],
    "collection.remind_unpaid": ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"],
    "collection.announce_update": ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"],
    "member.create": ["actor_name", "community_id", "community_name", "community_slug", "member_code", "member_name"],
    "member.approve_join": ["actor_name", "community_id", "community_name", "community_slug", "member_code", "member_name"],
    "member.join_via_invite": ["actor_name", "community_id", "community_name", "community_slug", "member_name"],
    "member.reject_join": ["actor_name", "community_id", "community_name", "community_slug", "member_name"],
    "officer_invitation.accept": ["actor_name", "community_id", "community_name", "community_slug", "officer_role"],
    "officer_term.end": ["actor_name", "community_id", "community_name", "community_slug", "end_reason", "officer_role"],
  };

  it("has a fixed key set per action", () => {
    for (const [action, keys] of Object.entries(KEYS)) {
      assert.deepEqual(Object.keys(buildPayload(msg({ action }), facts)).sort(), keys, action);
    }
  });

  it("has no key that could carry a contact detail or a note, for any action", () => {
    const banned = /email|phone|address|reason|note|comment|message|token|password|secret|state|contact|recipient/i;
    for (const action of WATCHED_ACTIONS) {
      for (const key of Object.keys(buildPayload(msg({ action }), facts))) {
        assert.ok(!banned.test(key) || key === "end_reason", `${action} has a suspicious key: ${key}`);
      }
    }
  });

  it("cannot be made to carry an address by a hostile fact object", () => {
    const hostile = { ...facts, email: "leak@example.com", phone: "+2348000000000", reason: "officer text" } as unknown as typeof facts;
    for (const action of WATCHED_ACTIONS) {
      const json = JSON.stringify(buildPayload(msg({ action }), hostile));
      assert.ok(!json.includes("leak@example.com") && !json.includes("2348000000000") && !json.includes("officer text"), action);
    }
  });

  it("redacts an email address typed as a name, and clamps long values", () => {
    const p = buildPayload(msg({ action: "member.create" }), { ...facts, memberName: "bob@example.com", communityName: "x".repeat(900) });
    assert.equal(p["member_name"], "[email removed]");
    assert.equal(String(p["community_name"]).length, 120);
    // Same behaviour as the database trigger: the angle brackets are part of the matched run of non-space characters.
    assert.equal(redactEmails("Bob <bob@example.com> and carol@example.org"), "Bob [email removed] and [email removed]");
    assert.equal(redactEmails("@ada and see @ the meeting"), "@ada and see @ the meeting");
  });

  it("copes with absent facts", () => {
    const p = buildPayload(msg({ action: "officer_term.end" }), {});
    assert.equal(p["officer_role"], null);
    assert.equal(p["community_id"], COMMUNITY);
  });
});

describe("member announcements: collection payload facts", () => {
  const base = { communitySlug: "kwasu", collectionName: "Dues", collectionSlug: "dues", communityName: "KWASU Alumni" };
  const ctx = {
    ...base,
    announcementContext: true,
    collectionDescription: "Pay by Friday. Ask ada@example.com",
    amountModel: "fixed",
    fixedAmountKobo: "500000",
    deadlineAt: "2026-12-31T22:59:00.000Z",
    changedFields: ["deadline", "description"],
  };

  it("adds nothing unless the announcement context was read", () => {
    const p = buildPayload(msg({ action: "collection.publish" }), { ...ctx, announcementContext: false });
    assert.deepEqual(Object.keys(p).sort(), ["actor_name", "collection_name", "collection_slug", "community_id", "community_slug"]);
  });

  it("publish: community name, redacted description, digit-string kobo, ISO deadline; no changed_fields", () => {
    const p = buildPayload(msg({ action: "collection.publish" }), ctx);
    assert.equal(p["community_name"], "KWASU Alumni");
    assert.equal(p["collection_description"], "Pay by Friday. Ask [email removed]");
    assert.equal(p["fixed_amount_kobo"], "500000");
    assert.equal(p["deadline_at"], "2026-12-31T22:59:00.000Z");
    assert.ok(!("changed_fields" in p));
  });

  it("announce_update: changed_fields as an allow-listed comma list", () => {
    const p = buildPayload(msg({ action: "collection.announce_update" }), ctx);
    assert.equal(p["changed_fields"], "description,deadline");
  });

  it("rejects malformed money and dates rather than passing them through", () => {
    for (const bad of ["0", "-5", "12.5", "1e9", "abc", "1234567890123456"]) {
      assert.equal(buildPayload(msg({ action: "collection.publish" }), { ...ctx, fixedAmountKobo: bad })["fixed_amount_kobo"], null, bad);
    }
    assert.equal(buildPayload(msg({ action: "collection.publish" }), { ...ctx, deadlineAt: "next friday" })["deadline_at"], null);
  });

  it("clamps the description to 500 characters", () => {
    const p = buildPayload(msg({ action: "collection.publish" }), { ...ctx, collectionDescription: "x".repeat(2000) });
    assert.equal(String(p["collection_description"]).length, 500);
  });

  it("parseChangedFields keeps only allow-listed names, deduplicated, in a fixed order", () => {
    assert.deepEqual(parseChangedFields({ changed_fields: ["deadline", "name", "deadline", "drop table", "a@b.co", 5] }), ["name", "deadline"]);
    assert.deepEqual(parseChangedFields({ changed_fields: "deadline" }), []);
    assert.deepEqual(parseChangedFields(null), []);
  });
});
