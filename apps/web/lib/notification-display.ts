/**
 * notification-display.ts — pure presentation logic for in-app notifications.
 *
 * Extracted from NotificationItem so the title/description/deep-link mapping
 * can be unit-tested without a browser. The component keeps the icon mapping
 * (which pulls in React components) and this module stays free of JSX so it is
 * cheap to test.
 *
 * Every reader is a client-side render of `notification_events.payload`, which
 * is user/community-controlled text. The strings below are always rendered as
 * text (never as HTML), and the deep links are built only from a slug the
 * payload supplies; an absent slug yields no link rather than a broken one.
 */

export const NOTIFICATION_LABELS: Record<string, string> = {
  "collection.publish": "Collection published",
  // Historical rows only: payment-status targeting is disabled and no longer
  // creates deliveries (payment status cannot be established).
  "collection.publish_remind_unpaid": "Payment reminder",
  "collection.remind": "Collection reminder",
  // Organiser-sent (Phase 9, 2026-11-17): the database chose only members it
  // knows have not paid this collection.
  "collection.remind_unpaid": "Payment reminder",
  "collection.announce_update": "Collection updated",
  "member.approve_join": "Membership approved",
  "member.join_via_invite": "New member joined",
  // 20261207100100: told to the community's notification contact.
  "withdrawal_approver.designated": "Second approver designated",
  "withdrawal_approver.change_approved": "Second approver changed",
};

export function getNotificationLabel(eventType: string): string {
  return NOTIFICATION_LABELS[eventType] ?? "Notification";
}

/**
 * The in-app destination for a notification, or null when the payload lacks the
 * slug needed to build one (the item then renders as a non-navigating button).
 */
export function getNotificationDeepLink(eventType: string, payload: Record<string, unknown>): string | null {
  const slug = typeof payload.community_slug === "string" ? payload.community_slug : undefined;
  if (!slug) return null;

  switch (eventType) {
    // Collection notifications go to MEMBERS, so they open the public
    // collection page (/{community}/{collection}) — the page a member can
    // use without officer access. The /c/{slug}/... dashboard is officer-only.
    // Without a collection slug there is no member page to open: no link.
    case "collection.publish":
    case "collection.publish_remind_unpaid":
    case "collection.remind":
    case "collection.remind_unpaid":
    case "collection.announce_update": {
      const colSlug = typeof payload.collection_slug === "string" ? payload.collection_slug : undefined;
      return colSlug ? `/${slug}/${colSlug}` : null;
    }
    case "member.approve_join":
      return `/c/${slug}/members`;
    case "member.join_via_invite":
      return `/c/${slug}/members`;
    // The recipient is an officer (the notification contact); the change and
    // its history live in Settings → Team.
    case "withdrawal_approver.designated":
    case "withdrawal_approver.change_approved":
      return `/c/${slug}/settings`;
    default:
      return null;
  }
}

/** A human description built from the event payload, with a safe fallback when a field is missing. */
export function getNotificationDescription(eventType: string, payload: Record<string, unknown>): string {
  switch (eventType) {
    case "collection.publish": {
      const name = typeof payload.collection_name === "string" ? payload.collection_name : undefined;
      return name ? `${name} is now live` : "A collection is now live";
    }
    case "collection.remind_unpaid": {
      const name = typeof payload.collection_name === "string" ? payload.collection_name : undefined;
      return name ? `You haven't contributed to ${name} yet` : "You have a payment reminder";
    }
    case "collection.publish_remind_unpaid":
    case "collection.remind": {
      // Never claims the reader owes money: payment status is not recorded.
      const name = typeof payload.collection_name === "string" ? payload.collection_name : undefined;
      return name ? `Reminder: ${name}` : "A collection reminder";
    }
    case "collection.announce_update": {
      const name = typeof payload.collection_name === "string" ? payload.collection_name : undefined;
      return name ? `${name} has been updated` : "A collection has been updated";
    }
    case "member.approve_join":
      return "Your membership has been approved";
    case "member.join_via_invite": {
      const name = typeof payload.member_name === "string" ? payload.member_name : undefined;
      return name ? `${name} joined the community` : "Someone joined the community";
    }
    case "withdrawal_approver.designated":
    case "withdrawal_approver.change_approved": {
      const person = withOffice(payload.new_name, payload.new_office);
      const previous = withOffice(payload.previous_name, payload.previous_office);
      if (!person) return "The withdrawal second approver has changed";
      return eventType === "withdrawal_approver.change_approved" && previous
        ? `${person} replaces ${previous} as withdrawal second approver`
        : `${person} is now the withdrawal second approver`;
    }
    default:
      return "New notification";
  }
}

/** "Name — Office" from two payload values; null without a name. */
function withOffice(name: unknown, office: unknown): string | null {
  if (typeof name !== "string" || name.trim() === "") return null;
  return typeof office === "string" && office.trim() !== "" ? `${name} — ${office}` : name;
}
