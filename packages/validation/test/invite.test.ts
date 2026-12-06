import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  createOfficerInvitationSchema,
  createOfficialInvitationSchema,
  redeemInviteLinkSchema,
  setOfficialAccessSchema,
} from "../src/invite.ts";

describe("redeemInviteLinkSchema", () => {
  it("requires a phone number — app.redeem_invite_link needs one to place the member on the roll", () => {
    const result = redeemInviteLinkSchema.safeParse({ token: "abc123", fullName: "Anon Joiner" });
    assert.equal(result.success, false);
  });

  it("accepts a minimal valid join", () => {
    const result = redeemInviteLinkSchema.safeParse({ token: "abc123", fullName: "Anon Joiner", phoneE164: "+2348012345678" });
    assert.equal(result.success, true);
  });
});

describe("createOfficerInvitationSchema", () => {
  it("rejects an invitation with neither a phone nor an email — app.create_officer_invitation requires one (UNREACHABLE)", () => {
    const result = createOfficerInvitationSchema.safeParse({
      communityId: crypto.randomUUID(),
      role: "admin",
    });
    assert.equal(result.success, false);
  });

  it("accepts an invitation reachable by email alone", () => {
    const result = createOfficerInvitationSchema.safeParse({
      communityId: crypto.randomUUID(),
      role: "admin",
      inviteeEmail: "officer@example.test",
    });
    assert.equal(result.success, true);
  });
});

describe("createOfficialInvitationSchema (20261208100100)", () => {
  const base = {
    communityId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    title: "Financial Secretary",
    permissions: ["member.create", "collection.draft", "member.create"],
    inviteeName: "Ada Official",
    inviteeEmail: "ada@example.test",
  };

  it("requires a title — the title is a label, so it must be given explicitly", () => {
    assert.equal(createOfficialInvitationSchema.safeParse({ ...base, title: " " }).success, false);
  });

  it("requires the person's name and a way to reach them", () => {
    assert.equal(createOfficialInvitationSchema.safeParse({ ...base, inviteeName: "" }).success, false);
    assert.equal(createOfficialInvitationSchema.safeParse({ ...base, inviteeEmail: undefined }).success, false);
  });

  it("de-duplicates and sorts permissions, and defaults the delegation scope to empty", () => {
    const parsed = createOfficialInvitationSchema.parse(base);
    assert.deepEqual(parsed.permissions, ["collection.draft", "member.create"]);
    assert.deepEqual(parsed.delegationScope, []);
  });

  it("rejects a malformed permission key (the database decides which real keys are allowed)", () => {
    assert.equal(createOfficialInvitationSchema.safeParse({ ...base, permissions: ["DROP TABLE"] }).success, false);
  });
});

describe("setOfficialAccessSchema", () => {
  it("leaves the delegation scope undefined when not supplied (keep current)", () => {
    const parsed = setOfficialAccessSchema.parse({
      officerTermId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      title: "Secretary",
      permissions: [],
    });
    assert.equal(parsed.delegationScope, undefined);
  });
});
