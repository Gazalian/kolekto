import "server-only";

import type {
  Collection,
  CollectionCodeSettings,
  CollectionField,
  CollectionItem,
  CollectionRecurrence,
  CollectionTier,
} from "@kolekto/db";
import { nairaInputFromKobo } from "@kolekto/domain";
import type { createClient } from "../../../../../lib/supabase/server.ts";
import { dateInputFromTimestamp } from "../collection-dates.ts";
import { emptyCodes } from "./codeDefaults.ts";
import { flowKeyFor } from "./flows.ts";
import type { ExistingDraft } from "./NewCollectionForm.tsx";

/**
 * Reading a draft back into the wizard (M7.6 part A4) — moved here unchanged
 * from `[collectionSlug]/continue/page.tsx` in session 87 so that `/new`
 * can do the same after a refresh (`/new?draft=<slug>`), instead of opening a
 * blank wizard while the draft sits elsewhere.
 *
 * "draft" — the draft, ready for the form. "not_found" — no row this caller
 * may see (RLS; indistinguishable from not existing, SEC-18). "not_draft" —
 * it has been published since.
 */
export async function loadExistingDraft(
  supabase: Awaited<ReturnType<typeof createClient>>,
  communityId: string,
  collectionSlug: string,
): Promise<{ kind: "draft"; existing: ExistingDraft } | { kind: "not_found" } | { kind: "not_draft" }> {
  const { data: row, error } = await supabase
    .from("collections")
    .select("*")
    .eq("community_id", communityId)
    .eq("slug", collectionSlug)
    .maybeSingle();
  // A failed read is not "not found": say so, rather than send the organiser to a 404.
  if (error) throw new Error("The draft could not be loaded. Refresh to try again.");
  if (!row) return { kind: "not_found" };
  const collection = row as Collection;
  if (collection.status !== "draft") return { kind: "not_draft" };

  const [
    { data: tiers },
    { data: items },
    { data: fields },
    { data: recurrence },
    { data: audienceGroups },
    { data: codeSettings },
    { count: referencesIssued },
    { data: galleryRows },
  ] = await Promise.all([
    supabase.from("collection_tiers").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_items").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_fields").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_recurrences").select("*").eq("collection_id", collection.id).maybeSingle(),
    supabase.from("collection_audience_groups").select("group_id").eq("collection_id", collection.id),
    supabase.from("collection_code_settings").select("*").eq("collection_id", collection.id).maybeSingle(),
    // Whether the format is still the organiser's to change. One issued
    // reference freezes it (CODE-04): it may already be printed on something.
    supabase
      .from("contributor_references")
      .select("id", { count: "exact", head: true })
      .eq("collection_id", collection.id),
    supabase.from("collection_images").select("url").eq("collection_id", collection.id).order("sort_order"),
  ]);
  const galleryUrls = ((galleryRows ?? []) as { url: string }[]).map((entry) => entry.url);

  const settings = codeSettings as CollectionCodeSettings | null;
  const flowKey = flowKeyFor(collection);

  const existing: ExistingDraft = {
    collectionId: collection.id,
    collectionSlug: collection.slug,
    flowKey,
    step: collection.draft_step,
    name: collection.name,
    description: collection.description ?? "",
    // Opening and closing are Lagos calendar dates (D-29); the wizard asks for a date only.
    startsAt: dateInputFromTimestamp(collection.starts_at),
    deadlineAt: dateInputFromTimestamp(collection.deadline_at),
    amountModel: collection.amount_model as ExistingDraft["amountModel"],
    participationMode: collection.participation_mode as "open" | "managed",
    fixedAmount: toNairaInput(collection.fixed_amount_kobo),
    minAmount: toNairaInput(collection.min_amount_kobo),
    maxAmount: toNairaInput(collection.max_amount_kobo),
    targetAmount: toNairaInput(collection.target_amount_kobo),
    visibility: collection.visibility === "public" ? "public" : "unlisted",
    coverImageUrl: collection.cover_image_url,
    // Before a gallery is saved, a fundraiser's cover is its one picture.
    galleryUrls: galleryUrls.length > 0 ? galleryUrls : collection.cover_image_url ? [collection.cover_image_url] : [],
    allowAnonymous: collection.allow_anonymous,
    showActivity: (collection.display_options as Record<string, unknown> | null)?.show_recent_contributors === true,
    // Carried through so saving a step never resets what Settings set.
    allowNonMembers: collection.allow_non_members,
    thankYouMessage: collection.thank_you_message ?? "",
    suggestedAmounts: (collection.suggested_amounts_kobo ?? []).map((amount) => toNairaInput(amount)),
    story: {
      what: collection.story_what ?? "",
      why: collection.story_why ?? "",
      impact: collection.story_impact ?? "",
    },
    tiers: ((tiers ?? []) as CollectionTier[]).map((tier) => ({
      id: tier.id,
      name: tier.name,
      description: tier.description ?? "",
      price: toNairaInput(tier.price_kobo),
      quantityLimit: tier.quantity_limit === null ? "" : String(tier.quantity_limit),
      perOrderLimit: tier.per_order_limit === null ? "" : String(tier.per_order_limit),
      codePrefix: tier.code_prefix ?? "",
    })),
    items: ((items ?? []) as CollectionItem[]).map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description ?? "",
      price: toNairaInput(item.price_kobo),
      quantityAvailable: item.quantity_available === null ? "" : String(item.quantity_available),
      maxPerOrder: item.max_per_order === null ? "" : String(item.max_per_order),
      imageUrl: item.image_url ?? undefined,
    })),
    event: {
      startsAt: toLocalInput(collection.event_starts_at),
      endsAt: toLocalInput(collection.event_ends_at),
      venue: collection.venue ?? "",
      collectAttendeeDetails: collection.collect_attendee_details,
    },
    recurrence: recurrence
      ? {
          frequency: (recurrence as CollectionRecurrence).frequency,
          intervalCount: String((recurrence as CollectionRecurrence).interval_count),
          startsOn: (recurrence as CollectionRecurrence).starts_on ?? "",
          dueAfterDays: String((recurrence as CollectionRecurrence).due_after_days),
          graceDays: String((recurrence as CollectionRecurrence).grace_days ?? 0),
          endMode: (recurrence as CollectionRecurrence).period_count
            ? "count"
            : (recurrence as CollectionRecurrence).ends_on
              ? "date"
              : "none",
          endsOn: (recurrence as CollectionRecurrence).ends_on ?? "",
          periodCount: (recurrence as CollectionRecurrence).period_count
            ? String((recurrence as CollectionRecurrence).period_count)
            : "",
        }
      : {
          frequency: "monthly",
          intervalCount: "1",
          startsOn: "",
          dueAfterDays: "0",
          graceDays: "0",
          endMode: "none",
          endsOn: "",
          periodCount: "",
        },
    questions: ((fields ?? []) as CollectionField[]).map((field) => ({
      // The question's own key, which is how the server matches it to the
      // existing row rather than creating a second one.
      key: field.key,
      label: field.label,
      type: field.type as "text" | "number" | "single_select" | "date",
      options: (field.options ?? []).join(", "),
      required: field.required,
    })),
    audienceMode: collection.audience_mode as ExistingDraft["audienceMode"],
    audienceGroupIds: (audienceGroups ?? []).map((group) => group.group_id as string),
    feeMode: collection.fee_mode === "contributor_pays" ? "contributor_pays" : "community_absorbs",
    codes: settings
      ? {
          enabled: collection.codes_enabled,
          prefix: settings.prefix ?? "",
          separator: (settings.separator as ExistingDraft["codes"]["separator"]) ?? "-",
          digits: String(settings.digits),
          startNumber: String(settings.start_number),
          style: settings.style,
        }
      : { ...emptyCodes(), enabled: collection.codes_enabled },
    codesLocked: (referencesIssued ?? 0) > 0,
  };

  return { kind: "draft", existing };
}

/**
 * Kobo back to what somebody typed, kobo included. This used to keep whole
 * naira only, so a draft saved at ₦5,000.50 reopened as 5000 and was saved
 * back as ₦5,000.00 on the next Continue.
 */
function toNairaInput(value: number | null): string {
  return nairaInputFromKobo(value);
}

/** A timestamp back into the value a datetime-local input wants, or a date input for a plain day. */
function toLocalInput(value: string | null): string {
  if (!value) return "";
  return value.slice(0, 16);
}
