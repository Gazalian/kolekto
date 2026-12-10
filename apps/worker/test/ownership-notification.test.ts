import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { eventPolicy } from "../src/communication-policy.ts";
import { isEmailEvaluationEvent } from "../src/notification-eligibility.ts";
import { hasTemplate, renderTemplate } from "../src/notification-email-templates.ts";
import { buildPayload, eventKey, isWatchedAction, parseOwnershipChange, recipientPlan, type AuditMessage } from "../src/notification-rules.ts";

const OUTGOING = "a1000000-0000-4000-8000-000000000011";
const SUCCESSOR = "a1000000-0000-4000-8000-000000000012";
const ACTIONS = ["ownership.succession_requested", "ownership.transferred", "ownership.succession_declined"] as const;

const message = (action: string, after: Record<string, unknown>): AuditMessage => ({
  audit_log_id: "a1900000-0000-4000-8000-000000000001",
  community_id: "a1100000-0000-4000-8000-00000000000b",
  action,
  actor_type: "officer",
  actor_user_id: action === "ownership.transferred" ? SUCCESSOR : OUTGOING,
  actor_name: action === "ownership.transferred" ? "Pat Official" : "Olu Owner",
  object_type: "ownership_succession",
  object_id: "a1900000-0000-4000-8000-000000000009",
  after_state: after,
  before_state: null,
  created_at: "2026-12-08T10:00:00.000Z",
});

const requested = {
  succession_id: "a1900000-0000-4000-8000-000000000009",
  outgoing_user_id: OUTGOING,
  successor_user_id: SUCCESSOR,
  outgoing_name: "Olu Owner",
  successor_name: "Pat Official",
};
const transferred = {
  succession_id: "a1900000-0000-4000-8000-000000000009",
  previous_owner_user_id: OUTGOING,
  new_owner_user_id: SUCCESSOR,
  initiated_by: OUTGOING,
  previous_owner_name: "Olu Owner",
  new_owner_name: "Pat Official",
};

describe("ownership hand-over notifications (20261212100000)", () => {
  it("are watched, essential, told to the person named — not by the per-event eligibility path", () => {
    for (const action of ACTIONS) {
      assert.ok(isWatchedAction(action), action);
      assert.deepEqual(eventPolicy(action), { category: "essential", emailFanout: "access_subject" });
      assert.deepEqual(recipientPlan(action), { kind: "officer_term_holder" });
      assert.equal(isEmailEvaluationEvent(action), false, action);
      assert.ok(hasTemplate(action), action);
    }
  });

  it("key each on the hand-over itself, so a redelivered message makes no second event", () => {
    const m = message("ownership.transferred", transferred);
    assert.equal(eventKey(m.action, m.object_id, m.audit_log_id), `ownership.transferred:${m.object_id}`);
  });

  it("address the successor when offered and the new owner when completed, read defensively", () => {
    assert.equal(parseOwnershipChange("ownership.succession_requested", requested).subjectUserId, SUCCESSOR);
    assert.equal(parseOwnershipChange("ownership.transferred", transferred).subjectUserId, SUCCESSOR);
    // The outgoing owner is never the recipient of these two.
    assert.notEqual(parseOwnershipChange("ownership.transferred", transferred).subjectUserId, OUTGOING);
    const bad = parseOwnershipChange("ownership.transferred", { new_owner_user_id: "nope", new_owner_name: 7 });
    assert.equal(bad.subjectUserId, null);
    assert.equal(bad.successorName, null);
    assert.equal(parseOwnershipChange("something.else", requested).subjectUserId, null);
  });

  it("carry names and the community only — never an id, address or anything else from the row", () => {
    const m = message("ownership.succession_requested", { ...requested, email: "pat@example.test" });
    const payload = buildPayload(m, {
      communityName: "Unity Club",
      communitySlug: "unity-club",
      ownershipChange: parseOwnershipChange(m.action, m.after_state),
    });
    assert.equal(payload["outgoing_name"], "Olu Owner");
    assert.equal(payload["successor_name"], "Pat Official");
    assert.equal(payload["community_slug"], "unity-club");
    for (const banned of ["email", "successor_user_id", "outgoing_user_id", "phone", "reason"]) {
      assert.equal(Object.hasOwn(payload, banned), false, banned);
    }
    const leaky = buildPayload(message("ownership.transferred", {}), {
      ownershipChange: parseOwnershipChange("ownership.transferred", { new_owner_name: "x@y.com" }),
    });
    assert.equal(leaky["successor_name"], "[email removed]");
  });

  it("render an offer that asks for an answer, and a completion, escaped, with a settings link", () => {
    const offer = message("ownership.succession_requested", requested);
    const pOffer = buildPayload(offer, { communityName: "Unity <Club>", communitySlug: "unity-club", ownershipChange: parseOwnershipChange(offer.action, requested) });
    const e1 = renderTemplate({ eventType: offer.action, payload: pOffer, appBaseUrl: "https://app.kolekto.ng" });
    assert.ok(e1);
    assert.match(e1.subject, /asked to take over as owner/);
    assert.match(e1.text, /Olu Owner has asked you to take over/);
    assert.match(e1.text, /Nothing changes until you accept/);
    assert.match(e1.text, /https:\/\/app\.kolekto\.ng\/c\/unity-club\/settings/);
    assert.ok(e1.html.includes("Unity &lt;Club&gt;"));
    assert.ok(!e1.html.includes("Unity <Club>"));

    const done = message("ownership.transferred", transferred);
    const pDone = buildPayload(done, { communityName: "Unity Club", communitySlug: "unity-club", ownershipChange: parseOwnershipChange(done.action, transferred) });
    const e2 = renderTemplate({ eventType: done.action, payload: pDone });
    assert.ok(e2);
    assert.match(e2.subject, /you are now the owner/);
    assert.match(e2.text, /Olu Owner has handed over ownership/);
  });

  it("20261212100100: a decline is told to the outgoing owner, who is still the owner", () => {
    const declined = {
      succession_id: "a1900000-0000-4000-8000-000000000009",
      outgoing_user_id: OUTGOING,
      successor_user_id: SUCCESSOR,
      outgoing_name: "Olu Owner",
      successor_name: "Pat Official",
    };
    const change = parseOwnershipChange("ownership.succession_declined", declined);
    assert.equal(change.subjectUserId, OUTGOING, "the owner who asked, never the successor");
    const m = message("ownership.succession_declined", declined);
    const payload = buildPayload(m, { communityName: "Unity Club", communitySlug: "unity-club", ownershipChange: change });
    assert.equal(payload["successor_name"], "Pat Official");
    for (const banned of ["successor_user_id", "outgoing_user_id", "email"]) assert.equal(Object.hasOwn(payload, banned), false, banned);
    const e = renderTemplate({ eventType: m.action, payload, appBaseUrl: "https://app.kolekto.ng" });
    assert.ok(e);
    assert.match(e.subject, /hand-over request was declined/);
    assert.match(e.text, /Pat Official has declined to take over as owner of Unity Club/);
    assert.match(e.text, /you are still the owner/);
    assert.match(e.text, /https:\/\/app\.kolekto\.ng\/c\/unity-club\/settings/);
  });
});
