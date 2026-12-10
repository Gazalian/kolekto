import { describe, expect, it } from "vitest";
import {
  getNotificationDeepLink,
  getNotificationDescription,
  getNotificationLabel,
} from "./notification-display.ts";

describe("getNotificationLabel", () => {
  it("maps known event types to a human label", () => {
    expect(getNotificationLabel("collection.publish")).toBe("Collection published");
    // M13.3: the "still owes payment" variant has its own label so a reader
    // can tell the two apart in the inbox.
    expect(getNotificationLabel("collection.publish_remind_unpaid")).toBe("Payment reminder");
    expect(getNotificationLabel("member.approve_join")).toBe("Membership approved");
    expect(getNotificationLabel("member.join_via_invite")).toBe("New member joined");
  });

  it("falls back to a generic label for unknown types", () => {
    expect(getNotificationLabel("something.unexpected")).toBe("Notification");
    expect(getNotificationLabel("unknown")).toBe("Notification");
  });
});

describe("getNotificationDeepLink", () => {
  it("links a collection notification to the PUBLIC collection page members can open, not the officer dashboard", () => {
    for (const type of ["collection.publish", "collection.remind", "collection.announce_update"]) {
      const link = getNotificationDeepLink(type, { community_slug: "lagos-alumni", collection_slug: "annual-dues" });
      expect(link).toBe("/lagos-alumni/annual-dues");
      expect(link?.startsWith("/c/")).toBe(false);
    }
  });

  it("gives no link (rather than an officer-only list) when the collection slug is missing", () => {
    expect(getNotificationDeepLink("collection.publish", { community_slug: "lagos-alumni" })).toBeNull();
  });

  it("links membership events to the members page", () => {
    expect(getNotificationDeepLink("member.approve_join", { community_slug: "lagos-alumni" })).toBe(
      "/c/lagos-alumni/members",
    );
    expect(getNotificationDeepLink("member.join_via_invite", { community_slug: "lagos-alumni" })).toBe(
      "/c/lagos-alumni/members",
    );
  });

  it("returns null (non-navigating) when the community slug is absent", () => {
    expect(getNotificationDeepLink("collection.publish", {})).toBeNull();
    expect(getNotificationDeepLink("member.approve_join", {})).toBeNull();
  });

  it("returns null for an unknown event type even with a slug", () => {
    expect(getNotificationDeepLink("something.unexpected", { community_slug: "lagos-alumni" })).toBeNull();
  });

  it("ignores a non-string slug rather than building a corrupt path", () => {
    // payload is user/community-controlled; a non-string must not leak into a URL.
    expect(getNotificationDeepLink("collection.publish", { community_slug: 42 })).toBeNull();
    expect(
      getNotificationDeepLink("collection.publish", { community_slug: "lagos-alumni", collection_slug: { a: 1 } }),
    ).toBeNull();
  });
});

describe("getNotificationDescription", () => {
  it("names the collection when present", () => {
    expect(getNotificationDescription("collection.publish", { collection_name: "Annual Dues" })).toBe(
      "Annual Dues is now live",
    );
  });

  it("falls back when the collection name is missing", () => {
    expect(getNotificationDescription("collection.publish", {})).toBe("A collection is now live");
  });

  it("the legacy payment-reminder variant is described as a neutral reminder, named when possible", () => {
    expect(
      getNotificationDescription("collection.publish_remind_unpaid", { collection_name: "Annual Dues" }),
    ).toBe("Reminder: Annual Dues");
    expect(getNotificationDescription("collection.publish_remind_unpaid", {})).toBe("A collection reminder");
  });

  it("no reminder text claims the reader owes money (payment status is not recorded)", () => {
    for (const type of ["collection.publish_remind_unpaid", "collection.remind"]) {
      expect(getNotificationDescription(type, { collection_name: "Dues" })).not.toMatch(/owe|outstanding|unpaid/i);
    }
  });

  it("labels, links and describes an organiser's payment reminder", () => {
    expect(getNotificationLabel("collection.remind_unpaid")).toBe("Payment reminder");
    expect(getNotificationDescription("collection.remind_unpaid", { collection_name: "Dues" })).toBe(
      "You haven't contributed to Dues yet",
    );
    expect(getNotificationDescription("collection.remind_unpaid", {})).toBe("You have a payment reminder");
    expect(getNotificationDeepLink("collection.remind_unpaid", { community_slug: "c", collection_slug: "dues" })).not.toBeNull();
  });

  it("labels and describes reminders and update announcements", () => {
    expect(getNotificationLabel("collection.remind")).toBe("Collection reminder");
    expect(getNotificationLabel("collection.announce_update")).toBe("Collection updated");
    expect(getNotificationDescription("collection.announce_update", { collection_name: "Dues" })).toBe("Dues has been updated");
  });

  it("describes an approved membership", () => {
    expect(getNotificationDescription("member.approve_join", {})).toBe("Your membership has been approved");
  });

  it("names the joining member when present, else a generic phrase", () => {
    expect(getNotificationDescription("member.join_via_invite", { member_name: "Ada Obi" })).toBe(
      "Ada Obi joined the community",
    );
    expect(getNotificationDescription("member.join_via_invite", {})).toBe("Someone joined the community");
  });

  it("ignores a non-string member name", () => {
    expect(getNotificationDescription("member.join_via_invite", { member_name: 7 })).toBe(
      "Someone joined the community",
    );
  });

  it("has a safe fallback for unknown event types", () => {
    expect(getNotificationDescription("something.unexpected", {})).toBe("New notification");
  });
});

describe("second-approver changes (20261207100100)", () => {
  const changed = {
    community_slug: "unity-club",
    previous_name: "Bola CoOwner",
    previous_office: "Vice President",
    new_name: "Dayo Admin",
    new_office: "Financial Secretary",
  };

  it("labels both events and opens the community settings", () => {
    expect(getNotificationLabel("withdrawal_approver.designated")).toBe("Second approver designated");
    expect(getNotificationLabel("withdrawal_approver.change_approved")).toBe("Second approver changed");
    expect(getNotificationDeepLink("withdrawal_approver.change_approved", changed)).toBe("/c/unity-club/settings");
    expect(getNotificationDeepLink("withdrawal_approver.designated", {})).toBeNull();
  });

  it("names both people as Name — Office", () => {
    expect(getNotificationDescription("withdrawal_approver.change_approved", changed)).toBe(
      "Dayo Admin — Financial Secretary replaces Bola CoOwner — Vice President as withdrawal second approver",
    );
    expect(getNotificationDescription("withdrawal_approver.designated", { new_name: "Dayo Admin", new_office: "Financial Secretary" })).toBe(
      "Dayo Admin — Financial Secretary is now the withdrawal second approver",
    );
    expect(getNotificationDescription("withdrawal_approver.change_approved", { new_name: 4 })).toBe("The withdrawal second approver has changed");
  });
});

describe("an official's own access changed (20261209100000)", () => {
  const p = { community_slug: "unity-club", community_name: "Unity Club", actor_name: "Ola Owner", granted: "balance.view,member.edit", removed: "audit.view", removed_all: false };

  it("labels all three events and opens the community", () => {
    for (const e of ["officer.access_changed", "officer.grant_permission", "officer.revoke_permission"]) {
      expect(getNotificationLabel(e)).toBe("Your access changed");
      expect(getNotificationDeepLink(e, p)).toBe("/c/unity-club");
    }
  });

  it("says who changed it and how much, by count", () => {
    expect(getNotificationDescription("officer.access_changed", p)).toBe("Ola Owner changed your access in Unity Club: 2 permissions added, 1 removed");
    expect(getNotificationDescription("officer.revoke_permission", { ...p, granted: null, removed: "audit.view" })).toBe(
      "Ola Owner changed your access in Unity Club: 1 permission removed",
    );
    expect(getNotificationDescription("officer.access_changed", { community_name: "Unity Club", title: "Treasurer" })).toBe("Your access in Unity Club changed");
  });

  it("removing every permission says so and links nowhere", () => {
    const all = { ...p, granted: null, removed: "balance.view", removed_all: true };
    expect(getNotificationDescription("officer.access_changed", all)).toBe("All of your permissions in Unity Club have been removed");
    expect(getNotificationDeepLink("officer.access_changed", all)).toBeNull();
  });
});

describe("ownership hand-over (20261212100000)", () => {
  const p = { community_slug: "unity-club", community_name: "Unity Club", outgoing_name: "Olu Owner", successor_name: "Pat Official" };

  it("labels both events and opens Settings, where the offer is answered", () => {
    expect(getNotificationLabel("ownership.succession_requested")).toBe("Ownership hand-over");
    expect(getNotificationLabel("ownership.transferred")).toBe("You are now the owner");
    expect(getNotificationDeepLink("ownership.succession_requested", p)).toBe("/c/unity-club/settings");
    expect(getNotificationDeepLink("ownership.transferred", p)).toBe("/c/unity-club/settings");
    expect(getNotificationDeepLink("ownership.transferred", { community_name: "Unity Club" })).toBeNull();
  });

  it("says who asked and for which community, with safe fallbacks", () => {
    expect(getNotificationDescription("ownership.succession_requested", p)).toBe("Olu Owner has asked you to take over as owner of Unity Club");
    expect(getNotificationDescription("ownership.succession_requested", {})).toBe("The owner has asked you to take over as owner of a community");
    expect(getNotificationDescription("ownership.transferred", p)).toBe("You are now the owner of Unity Club");
  });

  it("20261212100100: a decline tells the owner who asked", () => {
    expect(getNotificationLabel("ownership.succession_declined")).toBe("Hand-over declined");
    expect(getNotificationDeepLink("ownership.succession_declined", p)).toBe("/c/unity-club/settings");
    expect(getNotificationDescription("ownership.succession_declined", p)).toBe(
      "Pat Official declined to take over as owner of Unity Club; you are still the owner",
    );
    expect(getNotificationDescription("ownership.succession_declined", {})).toBe(
      "The person you chose declined to take over as owner of your community; you are still the owner",
    );
  });
});
