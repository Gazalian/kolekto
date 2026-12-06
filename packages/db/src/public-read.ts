/**
 * public-read.ts — the anonymous read path for a published collection page.
 *
 * write.ts states the rule this file is the exception to, and the exception is
 * structural rather than convenient. Ordinary reads go through the browser's
 * own Supabase client against `public` tables under RLS. A contributor has no
 * session, `anon` holds SELECT on no table at all (20260917121100: "anon gets
 * NOTHING"), and the entire anonymous surface is three SECURITY DEFINER
 * functions in the `app` schema — which PostgREST does not serve (ADR 0011).
 *
 * So the only way to read a public collection page is this: the Next.js server
 * calls those functions over the direct connection, as `anon`, and renders the
 * result. The connection is privileged; the role it runs as is not, and the
 * functions return whitelisted columns whatever the role.
 *
 * MONEY ARRIVES AS A STRING. `postgres` returns int8 as text rather than a
 * lossy JS number (see client.ts), and it is kept that way here: the caller
 * passes it to `@kolekto/domain`'s `kobo()`, which is where a monetary value
 * becomes a number of any kind (ADR 0003).
 */

import { ANONYMOUS, type CallerContext, withCallerContext } from "./client.ts";

export interface PublicCollection {
  collection_id: string;
  collection_name: string;
  description: string | null;
  cover_image_url: string | null;
  category: string;
  participation_mode: "open" | "managed";
  amount_model: "fixed" | "open_amount" | "tiers" | "per_member" | "items";
  /** Whether this collection repeats. A recurring charge reads differently from a one-off on the public page (§10). */
  schedule: "one_time" | "recurring";
  /** Whether this collection is for anyone with the link, or for a named list of members. Who those members are never travels. */
  audience_mode: "all_members" | "groups" | "selected_members" | "public";
  payment_plan: "full_only" | "installments_allowed";
  fixed_amount_kobo: string | null;
  min_amount_kobo: string | null;
  max_amount_kobo: string | null;
  target_amount_kobo: string | null;
  /** One-tap choices on an open collection. A suggestion, never a charge — the amount is still resolved server-side. */
  suggested_amounts_kobo: string[];
  deadline_at: Date | null;
  /** When the event is, as opposed to when the collection closes. */
  event_starts_at: Date | null;
  event_ends_at: Date | null;
  venue: string | null;
  /** §18: whether the public form asks for one name per ticket unit ordered, not only the buyer's. */
  collect_attendee_details: boolean;
  /** §5/§19. Null on every collection whose category is not `fundraiser`. */
  story_what: string | null;
  story_why: string | null;
  story_impact: string | null;
  /** "scheduled": published, opening on `starts_at`'s Lagos calendar day; no payment until then (20261130100000). */
  status: "scheduled" | "active" | "paused" | "closed";
  display_options: Record<string, boolean>;
  fee_mode: "community_absorbs" | "contributor_pays";
  thank_you_message: string | null;
  community_name: string;
  community_logo_url: string | null;
  community_verified: "unverified" | "pending" | "verified" | "rejected" | "expired";
  /** How often a recurring collection repeats. Null on every collection that does not (M7.6 part V). */
  recurrence_frequency: "weekly" | "monthly" | "quarterly" | "yearly" | null;
  /** "every 2 months" is interval 2 on a monthly frequency. */
  recurrence_interval: number | null;
  /** How many days after a period opens the charge is due. */
  recurrence_due_after_days: number | null;
  /** When contributions open: 00:00 Africa/Lagos on the opening date (D-29). Null = open from publication. */
  starts_at: Date | null;
  /** 20261204100300: the first period's start, `YYYY-MM-DD` (a Lagos date). Null when the collection does not repeat. */
  recurrence_starts_on: string | null;
  /** The last period is the last one starting on or before this date. Null = no end date. */
  recurrence_ends_on: string | null;
  /** How many periods the plan runs for. Null = no fixed number. */
  recurrence_period_count: number | null;
  /** The earliest due date of an OPENED period that is today or later (Lagos). Opened periods keep their own due date. */
  recurrence_next_open_due_on: string | null;
  /** The start of the latest opened period; later periods follow the current plan. */
  recurrence_last_opened_on: string | null;
}

export interface PublicCollectionTier {
  tier_id: string;
  name: string;
  description: string | null;
  price_kobo: string;
  quantity_limit: number | null;
  per_order_limit: number | null;
  sort_order: number;
}

export interface PublicCollectionItem {
  item_id: string;
  name: string;
  description: string | null;
  price_kobo: string;
  /** How many are left to sell. `null` is unlimited, which is not the same as none. */
  quantity_available: number | null;
  max_per_order: number | null;
  image_url: string | null;
  sort_order: number;
}

export interface PublicCollectionField {
  field_id: string;
  key: string;
  label: string;
  type: "text" | "number" | "single_select" | "date";
  options: string[] | null;
  required: boolean;
  sort_order: number;
}

/** A `date` column as `YYYY-MM-DD`, however the driver hands it over (a UTC-midnight Date or text). */
function calendarDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/** `null` when no published collection lives at that address — a draft, an unknown slug and a members-only collection are deliberately indistinguishable (SEC-12). */
export async function getPublicCollection(
  communitySlug: string,
  collectionSlug: string,
): Promise<PublicCollection | null> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollection[]>`select * from app.get_public_collection(${communitySlug}, ${collectionSlug})`,
  );
  const row = rows[0];
  if (!row) return null;
  // Plan dates are Lagos calendar dates, never instants: kept as `YYYY-MM-DD`.
  return { ...row, recurrence_starts_on: calendarDate(row.recurrence_starts_on), recurrence_ends_on: calendarDate(row.recurrence_ends_on),
    recurrence_next_open_due_on: calendarDate(row.recurrence_next_open_due_on),
    recurrence_last_opened_on: calendarDate(row.recurrence_last_opened_on),
  };
}

/**
 * The organiser preview's view of the same two dates the public page gets
 * (app.recurring_opened_period_dates — the one SQL definition both use), read
 * as the signed-in officer: collection_cycles' RLS decides what they see, and
 * a caller who may not read the cycles gets nulls (the page then falls back to
 * the plan).
 */
export async function getRecurringOpenedPeriodDates(
  caller: CallerContext,
  collectionId: string,
): Promise<{ nextOpenDueOn: string | null; lastOpenedOn: string | null }> {
  const rows = await withCallerContext(caller, (tx) =>
    tx<{ next_open_due_on: unknown; last_opened_on: unknown }[]>`
      select next_open_due_on, last_opened_on from app.recurring_opened_period_dates(${collectionId}::uuid)`,
  );
  const row = rows[0];
  return { nextOpenDueOn: calendarDate(row?.next_open_due_on), lastOpenedOn: calendarDate(row?.last_opened_on) };
}

export async function getPublicCollectionTiers(collectionId: string): Promise<PublicCollectionTier[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionTier[]>`select * from app.get_public_collection_tiers(${collectionId})`,
  );
  return [...rows];
}

/** What an item collection offers. Hidden items never appear, and identity travels as `item_id` — the page sends back an id, never a name or a price. */
export async function getPublicCollectionItems(collectionId: string): Promise<PublicCollectionItem[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionItem[]>`select * from app.get_public_collection_items(${collectionId})`,
  );
  return [...rows];
}

// ── Live stock, gallery, progress, activity (20261201100000) ────────────────

/** What is left of one limited tier or item right now — the remainder checkout itself uses. Unlimited rows are absent. */
export interface PublicCollectionStock {
  tier_id: string | null;
  item_id: string | null;
  remaining: number;
}

/** A display figure only: checkout re-checks stock under a row lock. */
export async function getPublicCollectionStock(collectionId: string): Promise<PublicCollectionStock[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionStock[]>`select * from app.get_public_collection_stock(${collectionId})`,
  );
  return [...rows];
}

/** A fundraiser's gallery, in order. Empty for every other collection, and for a fundraiser that only has a cover. */
export async function getPublicCollectionImages(collectionId: string): Promise<string[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<{ url: string }[]>`select url from app.get_public_collection_images(${collectionId})`,
  );
  return rows.map((row) => row.url);
}

/**
 * A fundraiser's public progress. Amounts are integer kobo as digit strings.
 * Each figure is null when the host's display options hide it; the whole
 * thing is null for anything but a published fundraiser.
 */
export interface PublicCollectionProgress {
  /** Sum of applied contributions — the same rule the target-reached check uses. */
  raised_kobo: string | null;
  contribution_count: number | null;
  target_kobo: string | null;
  show_progress_bar: boolean;
  allow_anonymous: boolean;
  show_activity: boolean;
}

export async function getPublicCollectionProgress(collectionId: string): Promise<PublicCollectionProgress | null> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionProgress[]>`select * from app.get_public_collection_progress(${collectionId})`,
  );
  return rows[0] ?? null;
}

/** One recent gift. `display_name` is null for an anonymous giver (and for any gift with no recorded choice). */
export interface PublicCollectionActivity {
  display_name: string | null;
  amount_kobo: string;
  captured_at: Date;
}

export async function getPublicCollectionActivity(collectionId: string, limit = 20): Promise<PublicCollectionActivity[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionActivity[]>`select * from app.get_public_collection_activity(${collectionId}, ${limit})`,
  );
  return [...rows];
}

// ── Contributor self-identification (20260920170000) ───────────────────────
//
// findCollectionMember was removed in A2.2 (M9b3 revoked anon/authenticated
// execution of app.find_collection_member — owner decision D4). The membership
// pass flow (membershipPassSummary / confirmMembershipPass in membership.ts)
// replaces it.

export interface CollectionMemberContext {
  member_id: string;
  full_name: string;
  member_code: string | null;
  identifier_label: string | null;
  identifier_value: string | null;
  /** Null when this member has no obligation on this collection — they may still contribute if the collection lets them. */
  obligation_id: string | null;
  cycle_key: string | null;
  cycle_label: string | null;
  expected_amount_kobo: string | null;
  waived_amount_kobo: string | null;
  obligation_status: "unpaid" | "in_installments" | "overdue" | "paid" | "exempt" | "cancelled" | null;
  due_at: Date | null;
  /** "BIO26-0042" — this participation's reference, when the collection issues them (M7.6 part N). */
  contributor_reference: string | null;
}

/**
 * What an identified contributor is being asked for.
 *
 * `null` when the answer is no — a member who was archived since the lookup, an
 * id from another community, a collection that has closed. The reason is never
 * given, because every reason is a fact about somebody else.
 */
export async function getCollectionMemberContext(
  collectionId: string,
  memberId: string,
): Promise<CollectionMemberContext | null> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<CollectionMemberContext[]>`select * from app.get_collection_member_context(${collectionId}, ${memberId})`,
  );
  return rows[0] ?? null;
}

/** One of an identified member's own open periods on a recurring collection (20261202100000). */
export interface MemberPayablePeriod {
  obligation_id: string;
  cycle_key: string;
  label: string;
  period_start: string;
  period_end: string;
  due_on: string;
  overdue_after: string;
  expected_amount_kobo: string;
  waived_amount_kobo: string;
  /** paid | processing | review | due | overdue | not_yet_due | exempt | waived — derived from records. */
  state: string;
}

/**
 * The member's own periods, oldest first. Same gate as
 * getCollectionMemberContext: no rows unless the collection accepts
 * identification and the member is in its audience. The member id comes from
 * the server's signed contributor session, never from the page.
 */
export async function getMemberPayablePeriods(collectionId: string, memberId: string): Promise<MemberPayablePeriod[]> {
  return withCallerContext(ANONYMOUS, (tx) =>
    tx<MemberPayablePeriod[]>`
      select obligation_id, cycle_key, label, period_start::text, period_end::text, due_on::text, overdue_after::text,
             expected_amount_kobo::text, waived_amount_kobo::text, state
      from app.get_member_payable_periods(${collectionId}, ${memberId})
    `,
  );
}

export async function getPublicCollectionFields(collectionId: string): Promise<PublicCollectionField[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCollectionField[]>`select * from app.get_public_collection_fields(${collectionId})`,
  );
  return [...rows];
}

// ── Public community page (20261122140000, D-H / D-J) ───────────────────────

export interface PublicCommunity {
  community_id: string;
  slug: string;
  name: string;
  type: string;
  description: string | null;
  logo_url: string | null;
  location_state: string | null;
  location_city: string | null;
  institution: string | null;
  verification_status: string;
  /**
   * 20261207100000: always returned for a published page (required to
   * publish). Null only on a page published before the rule, which lacks one.
   */
  contact_email: string | null;
  contact_phone_e164: string | null;
  contact_whatsapp_e164: string | null;
  published_at: Date;
}

export interface PublicCommunityCollection {
  slug: string;
  name: string;
  description: string | null;
  cover_image_url: string | null;
  category: string;
  status: "active" | "paused" | "closed";
  amount_model: string;
  fixed_amount_kobo: string | null;
  min_amount_kobo: string | null;
  starts_at: Date | null;
  deadline_at: Date | null;
  event_starts_at: Date | null;
  published_at: Date | null;
}

/** A published, active, non-personal community's public identity, or null (the page is a 404). */
export async function getPublicCommunity(communitySlug: string): Promise<PublicCommunity | null> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCommunity[]>`select * from app.get_public_community(${communitySlug})`,
  );
  return rows[0] ?? null;
}

/** The collections that community LISTS publicly (visibility = public). Never link-only or members-only. */
export async function listPublicCommunityCollections(communitySlug: string): Promise<PublicCommunityCollection[]> {
  const rows = await withCallerContext(ANONYMOUS, (tx) =>
    tx<PublicCommunityCollection[]>`select * from app.get_public_community_collections(${communitySlug})`,
  );
  return [...rows];
}
