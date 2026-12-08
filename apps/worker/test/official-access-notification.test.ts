import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { eventChannelRequirement, eventPolicy } from "../src/communication-policy.ts";
import { hasTemplate, renderTemplate, type EventContext } from "../src/notification-email-templates.ts";
import { OFFICIAL_PERMISSION_LABELS, labelPermissions } from "../src/official-permission-labels.ts";
import { buildPayload, eventKey, isWatchedAction, parseAccessChange, recipientPlan, type AuditMessage } from "../src/notification-rules.ts";

// 20261209100000: an official is told when their own access changes.

const OFFICIAL = "8f6f1c1e-2b44-4f7e-9a63-3f1d1f0f2a11";
const BASE = "https://app.kolekto.example";

function message(action: string, after: Record<string, unknown> | null, before: Record<string, unknown> | null = null): AuditMessage {
  return {
    audit_log_id: "a1",
    community_id: "c1",
    action,
    actor_type: "officer",
    actor_user_id: "u-owner",
    actor_name: "Ola Owner",
    object_type: "officer_term",
    object_id: "t1",
    after_state: after,
    before_state: before,
    created_at: "2026-12-06T10:15:00.000+00:00",
  };
}

function render(action: string, payload: Record<string, unknown>, appBaseUrl: string | null = BASE) {
  const ctx: EventContext = { eventType: action, payload, ...(appBaseUrl ? { appBaseUrl } : {}) };
  return renderTemplate(ctx)!;
}

describe("access changes: watched, essential, told to the official", () => {
  for (const action of ["officer.access_changed", "officer.grant_permission", "officer.revoke_permission"]) {
    it(`${action} is watched, essential on email and in-app, and goes to the official`, () => {
      assert.equal(isWatchedAction(action), true);
      assert.equal(eventPolicy(action)?.category, "essential");
      assert.equal(eventPolicy(action)?.emailFanout, "access_subject");
      assert.equal(eventChannelRequirement(action, "email")?.kind, "always");
      assert.equal(eventChannelRequirement(action, "in_app")?.kind, "always");
      assert.deepEqual(recipientPlan(action), { kind: "officer_term_holder" });
      assert.equal(hasTemplate(action), true);
    });
  }
});

describe("event keys for access changes", () => {
  it("every audited change to the same official is its own event; a replay of one change is not", () => {
    for (const action of ["officer.access_changed", "officer.grant_permission", "officer.revoke_permission"]) {
      const first = eventKey(action, "term-1", "audit-1");
      const second = eventKey(action, "term-1", "audit-2");
      assert.notEqual(first, second, `${action}: a later change to the same term must not be swallowed`);
      assert.equal(eventKey(action, "term-1", "audit-1"), first, `${action}: a replay keeps its key`);
    }
  });
});

describe("parseAccessChange", () => {
  it("reads the official, what was granted and removed, and a title change", () => {
    const a = parseAccessChange(
      "officer.access_changed",
      {
        officer_user_id: OFFICIAL.toUpperCase(),
        title: "Financial Secretary",
        permissions: ["balance.view", "collection.draft"],
        granted: ["balance.view", "balance.view"],
        removed: ["member.create"],
        delegation_scope: ["member.create"],
      },
      { title: "Secretary", permissions: ["collection.draft", "member.create"] },
    );
    assert.deepEqual(a, {
      subjectUserId: OFFICIAL,
      granted: ["balance.view"],
      removed: ["member.create"],
      title: "Financial Secretary",
      previousTitle: "Secretary",
      removedAll: false,
    });
  });

  it("knows when every permission was removed", () => {
    const a = parseAccessChange("officer.access_changed", { officer_user_id: OFFICIAL, permissions: [], granted: [], removed: ["balance.view"] }, null);
    assert.equal(a.removedAll, true);
  });

  it("drops malformed keys and ids instead of trusting them", () => {
    const a = parseAccessChange(
      "officer.access_changed",
      { officer_user_id: "not-a-uuid", granted: ["<script>", "balance.view", 7, "DROP TABLE"], removed: "member.create" },
      null,
    );
    assert.equal(a.subjectUserId, null);
    assert.deepEqual(a.granted, ["balance.view"]);
    assert.deepEqual(a.removed, []);
  });

  it("single grant reads after_state; single revoke reads the narrow before_state", () => {
    assert.deepEqual(parseAccessChange("officer.grant_permission", { permission: "member.edit", officer_user_id: OFFICIAL }, null).granted, ["member.edit"]);
    const r = parseAccessChange("officer.revoke_permission", null, { permission: "member.edit", officer_user_id: OFFICIAL });
    assert.equal(r.subjectUserId, OFFICIAL);
    assert.deepEqual(r.removed, ["member.edit"]);
  });
});

describe("buildPayload for an access change", () => {
  it("holds keys, titles and the time; never the delegation scope or approver flags", () => {
    const msg = message("officer.access_changed", {
      officer_user_id: OFFICIAL,
      title: "Treasurer",
      permissions: ["balance.view"],
      granted: ["balance.view"],
      removed: [],
      delegation_scope: ["member.create"],
      sitting_second_approver_now_ineligible: true,
    });
    const p = buildPayload(msg, {
      communityName: "Access Union",
      communitySlug: "access-union",
      accessChange: parseAccessChange(msg.action, msg.after_state, msg.before_state),
    });
    assert.deepEqual(p, {
      actor_name: "Ola Owner",
      community_id: "c1",
      community_name: "Access Union",
      community_slug: "access-union",
      granted: "balance.view",
      removed: null,
      title: "Treasurer",
      previous_title: null,
      removed_all: false,
      changed_at: "2026-12-06T10:15:00.000+00:00",
    });
  });
});

describe("the access-change email", () => {
  const base = {
    actor_name: "Ola Owner",
    community_name: "Access Union",
    community_slug: "access-union",
    changed_at: "2026-12-06T10:15:00.000+00:00",
  };

  it("names what was added and removed in plain language, who changed it, when, and links to the community", () => {
    const r = render("officer.access_changed", {
      ...base,
      granted: "balance.view,withdrawal.second_approve",
      removed: "member.create",
      title: "Financial Secretary",
      previous_title: "Secretary",
      removed_all: false,
    });
    assert.equal(r.subject, "Your access to Access Union has changed");
    for (const part of [
      "Your access permissions for Access Union on Kolekto have been updated.",
      "You can now:",
      "View balances and withdrawals",
      "Can be chosen as the withdrawal second approver",
      "You can no longer:",
      "Add, import or invite members",
      "Office or title: Secretary → Financial Secretary",
      "Changed by: Ola Owner",
      "When: 6 Dec 2026",
      "Open Access Union: https://app.kolekto.example/c/access-union",
    ]) {
      assert.ok(r.text.includes(part), part);
    }
    assert.ok(!r.text.includes("balance.view"), "never shows raw permission keys");
    assert.ok(r.html.includes('href="https://app.kolekto.example/c/access-union"'));
  });

  it("revoking every permission says so, lists nothing, and has no link into the community", () => {
    const r = render("officer.access_changed", { ...base, granted: null, removed: "balance.view,member.create", removed_all: true });
    assert.equal(r.subject, "Your access to Access Union has been removed");
    assert.ok(r.text.includes("All of your permissions in Access Union on Kolekto have been removed."));
    assert.ok(!r.text.includes("You can no longer:"));
    assert.ok(!r.text.includes("https://"));
  });

  it("counts, never names, permissions from a predefined role that have no label", () => {
    const r = render("officer.access_changed", { ...base, removed: "balance.view,billing.change,report.download", removed_all: false });
    assert.ok(r.text.includes("View balances and withdrawals"));
    assert.ok(r.text.includes("2 other permissions from your previous role"));
    assert.ok(!r.text.includes("billing"));
  });

  it("a title-only change, as the trigger queues it (20261210110000: before_state is {title}), names both titles", () => {
    const msg = message("officer.access_changed", { officer_user_id: OFFICIAL, title: "Treasurer", permissions: ["balance.view"], granted: [], removed: [] }, { title: "Secretary" });
    const payload = buildPayload(msg, { communityName: "Access Union", communitySlug: "access-union", accessChange: parseAccessChange(msg.action, msg.after_state, msg.before_state) });
    assert.equal(payload["previous_title"], "Secretary");
    const r = render("officer.access_changed", payload);
    assert.ok(r.text.includes("Office or title: Secretary → Treasurer"));
    assert.ok(!r.text.includes("You can now:") && !r.text.includes("You can no longer:"));
  });

  it("single grant and single revoke render too", () => {
    assert.ok(render("officer.grant_permission", { ...base, granted: "member.edit" }).text.includes("You can now:\n  • Edit member records"));
    assert.ok(render("officer.revoke_permission", { ...base, removed: "member.edit" }).text.includes("You can no longer:\n  • Edit member records"));
  });

  it("escapes names in HTML", () => {
    const r = render("officer.access_changed", { ...base, community_name: "<b>Union</b>", actor_name: "A & B", granted: "balance.view" });
    assert.ok(r.html.includes("&lt;b&gt;Union&lt;/b&gt;"));
    assert.ok(r.html.includes("A &amp; B"));
    assert.ok(!r.html.includes("<b>Union</b>"));
  });
});

describe("permission labels", () => {
  it("name exactly the permissions the database lets an owner give (20261208100100)", () => {
    const sql = readFileSync(new URL("../../../supabase/migrations/20261208100100_official_access_permissions.sql", import.meta.url), "utf8");
    const at = sql.indexOf("set delegable = true");
    const open = sql.indexOf("(", sql.indexOf("where key in", at));
    const keys = [...sql.slice(open, sql.indexOf(");", open)).matchAll(/'([a-z_]+\.[a-z_]+)'/g)].map((m) => m[1]!).sort();
    assert.deepEqual(Object.keys(OFFICIAL_PERMISSION_LABELS).sort(), keys);
  });

  it("say exactly what the web app's access screen says (apps/web/lib/official-permissions.ts)", () => {
    const web = readFileSync(new URL("../../web/lib/official-permissions.ts", import.meta.url), "utf8");
    const pairs = [...web.matchAll(/key:\s*"([^"]+)",\s*label:\s*"([^"]+)"/g)].map((m) => [m[1]!, m[2]!] as const);
    assert.deepEqual(Object.fromEntries(pairs), { ...OFFICIAL_PERMISSION_LABELS });
  });

  it("labelPermissions keeps order and counts unknown keys", () => {
    assert.deepEqual(labelPermissions(["member.edit", "x.y", "audit.view"]), { labels: ["Edit member records", "View the audit log"], unnamed: 1 });
  });
});
