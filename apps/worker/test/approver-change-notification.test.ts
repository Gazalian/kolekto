import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { eventPolicy } from "../src/communication-policy.ts";
import { isEmailEvaluationEvent } from "../src/notification-eligibility.ts";
import { communitySettingsUrl, hasTemplate, renderTemplate } from "../src/notification-email-templates.ts";
import { buildPayload, eventKey, isWatchedAction, parseApproverChange, recipientPlan, type AuditMessage } from "../src/notification-rules.ts";

const CONTACT = "a9610000-0000-4000-8000-000000000003";
const ACTIONS = ["withdrawal_approver.designated", "withdrawal_approver.change_approved"] as const;

const message = (action: string, after: Record<string, unknown>): AuditMessage => ({
  audit_log_id: "a9690000-0000-4000-8000-000000000001",
  community_id: "a9620000-0000-4000-8000-00000000000a",
  action,
  actor_type: "officer",
  actor_user_id: "a9610000-0000-4000-8000-000000000002",
  actor_name: "Bola CoOwner",
  object_type: "withdrawal_approver_change",
  object_id: "a9690000-0000-4000-8000-000000000009",
  after_state: after,
  before_state: null,
  created_at: "2026-12-05T10:00:00.000Z",
});

const approved = {
  previous_name: "Bola CoOwner",
  previous_office: "Vice President",
  new_name: "Dayo Admin",
  new_office: "Financial Secretary",
  requested_by_name: "Amina Owner",
  approved_by_name: "Sola Admin",
  approved_by_office: "General Secretary",
  changed_at: "2026-12-05T10:00:00.123456+00:00",
  notify_user_id: CONTACT,
};

describe("second-approver change notifications (20261207100100)", () => {
  it("are watched, essential, and told to the notification contact — not by the per-event eligibility path", () => {
    for (const action of ACTIONS) {
      assert.ok(isWatchedAction(action), action);
      assert.deepEqual(eventPolicy(action), { category: "essential", emailFanout: "governance_contact" });
      assert.deepEqual(recipientPlan(action), { kind: "governance_contact" });
      assert.equal(isEmailEvaluationEvent(action), false, action);
      assert.ok(hasTemplate(action), action);
    }
  });

  it("key each change on its own object, so a redelivered message makes no second event", () => {
    const m = message("withdrawal_approver.change_approved", approved);
    assert.equal(eventKey(m.action, m.object_id, m.audit_log_id), `withdrawal_approver.change_approved:${m.object_id}`);
  });

  it("read the audit row defensively", () => {
    const c = parseApproverChange(approved);
    assert.equal(c.notifyUserId, CONTACT);
    assert.equal(c.newOffice, "Financial Secretary");
    assert.equal(c.changedAt, approved.changed_at);
    const bad = parseApproverChange({ notify_user_id: "not-a-uuid", new_name: 42, changed_at: "yesterday" });
    assert.equal(bad.notifyUserId, null);
    assert.equal(bad.newName, null);
    assert.equal(bad.changedAt, null);
    assert.equal(parseApproverChange(null).notifyUserId, null);
  });

  it("carry names, offices and the time — never the officer's free-text reason or an address", () => {
    const m = message("withdrawal_approver.change_approved", { ...approved, change_reason: "Bola resigned", reason: "x" });
    const payload = buildPayload(m, { communityName: "Unity Club", communitySlug: "unity-club", approverChange: parseApproverChange(m.after_state) });
    assert.equal(payload["previous_name"], "Bola CoOwner");
    assert.equal(payload["new_office"], "Financial Secretary");
    assert.equal(payload["approved_by_office"], "General Secretary");
    assert.equal(payload["community_slug"], "unity-club");
    for (const banned of ["change_reason", "reason", "note", "email", "phone", "notify_user_id"]) {
      assert.equal(Object.hasOwn(payload, banned), false, banned);
    }
    const leaky = buildPayload(message("withdrawal_approver.designated", { new_name: "x@y.com" }), {
      approverChange: parseApproverChange({ new_name: "x@y.com" }),
    });
    assert.equal(leaky["new_name"], "[email removed]");
  });

  it("render an email naming both people with their offices, escaped, with a settings link", () => {
    const m = message("withdrawal_approver.change_approved", approved);
    const payload = buildPayload(m, { communityName: "Unity <Club>", communitySlug: "unity-club", approverChange: parseApproverChange(approved) });
    const email = renderTemplate({ eventType: m.action, payload, appBaseUrl: "https://app.kolekto.ng" });
    assert.ok(email);
    assert.match(email.subject, /withdrawal second approver changed/);
    assert.match(email.text, /Previous approver: Bola CoOwner — Vice President/);
    assert.match(email.text, /New approver: Dayo Admin — Financial Secretary/);
    assert.match(email.text, /Approved by: Sola Admin — General Secretary/);
    assert.match(email.text, /https:\/\/app\.kolekto\.ng\/c\/unity-club\/settings/);
    assert.ok(email.html.includes("Unity &lt;Club&gt;"));
    assert.ok(!email.html.includes("Unity <Club>"));
    assert.doesNotMatch(email.text, /resigned/);
  });

  it("word the first designation as a designation", () => {
    const after = { new_name: "Dayo Admin", new_office: "Financial Secretary", requested_by_name: "Amina Owner", approved_by_name: null, notify_user_id: CONTACT };
    const m = message("withdrawal_approver.designated", after);
    const payload = buildPayload(m, { communityName: "Unity Club", communitySlug: "unity-club", approverChange: parseApproverChange(after) });
    const email = renderTemplate({ eventType: m.action, payload });
    assert.ok(email);
    assert.match(email.subject, /designated/);
    assert.match(email.text, /Second approver: Dayo Admin — Financial Secretary/);
    assert.match(email.text, /Designated by: Amina Owner/);
    assert.doesNotMatch(email.text, /Previous approver/);
  });

  it("build the settings link only from a safe base and slug", () => {
    assert.equal(communitySettingsUrl("https://app.kolekto.ng/x", "unity-club"), "https://app.kolekto.ng/c/unity-club/settings");
    assert.equal(communitySettingsUrl("javascript:alert(1)", "unity-club"), null);
    assert.equal(communitySettingsUrl("https://app.kolekto.ng", "../admin"), null);
    assert.equal(communitySettingsUrl(undefined, "unity-club"), null);
  });
});
