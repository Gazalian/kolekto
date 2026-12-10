/**
 * How a collection's audit entries read in its Collection history.
 *
 * The entries are the audit_logs rows whose object is this collection. Payment
 * and withdrawal events are recorded against their own objects, never the
 * collection, so nothing here repeats a row from the Payments or Withdrawals
 * views. Pure: no I/O, so the wording is testable.
 */

/** Plain-language names for the actions the database records against a collection. */
const ACTION_LABEL: Record<string, string> = {
  "collection.create": "Collection created",
  "collection.draft": "Saved as a draft",
  "collection.update": "Details edited",
  "collection.publish": "Published",
  "collection.publish_silent": "Published without notifying members",
  "collection.publish_remind_unpaid": "Published and members reminded",
  "collection.activate": "Started accepting contributions",
  "collection.pause": "Paused",
  "collection.resume": "Resumed",
  "collection.close": "Closed",
  "collection.archive": "Archived",
  "collection.delete_draft": "Draft deleted",
  "collection.share": "Shared",
  "collection.fee_mode_set": "Fee setting changed",
  "collection.set_audience": "Who can pay changed",
  "collection.set_event": "Event details changed",
  "collection.set_tiers": "Options changed",
  "collection.set_items": "Items changed",
  "collection.set_fields": "Questions changed",
  "collection.set_suggestions": "Suggested amounts changed",
  "collection.set_recurrence": "Repeat schedule changed",
  "collection.update_recurring_plan": "Recurring plan updated",
  "collection.open_cycle": "New period opened",
  "collection.set_story": "Story changed",
  "collection.set_cover": "Cover image changed",
  "collection.remove_cover": "Cover image removed",
  "collection.set_gallery": "Gallery changed",
  "collection.set_activity_visibility": "Public activity visibility changed",
  "collection.configure_codes": "Reference settings changed",
  "collection.code_settings_updated": "Reference settings changed",
  "collection.reference_issued": "References issued",
  "collection.change_amount": "Amount changed",
  "collection.amount_change_requested": "Amount change requested",
  "collection.amount_change_approved": "Amount change approved",
  "collection.amount_change_rejected": "Amount change rejected",
  "collection.amount_change_cancelled": "Amount change cancelled",
  "collection.announce_update": "Update announced to members",
  "collection.remind": "Reminder sent",
  "collection.remind_unpaid": "Reminder sent to members who have not paid",
  "collection.export_created": "Export downloaded",
  "contribution.acknowledge": "Payments acknowledged",
};

/** "collection.set_tiers" → "Options changed"; an action not listed reads as its own words, never as a raw key. */
export function historyLabel(action: string): string {
  const known = ACTION_LABEL[action];
  if (known) return known;
  const words = action.replace(/^collection\./, "").replace(/[._]/g, " ").trim();
  return words.length === 0 ? "Changed" : words[0]!.toUpperCase() + words.slice(1);
}

/** Who did it, as recorded at the time; "Kolekto" for an unnamed system entry. */
export function historyActor(entry: { actor_type: string; actor_name_snapshot: string }): string {
  const name = entry.actor_name_snapshot.trim();
  if (name) return name;
  return entry.actor_type === "system" ? "Kolekto" : "Someone";
}
