import { notFound } from "next/navigation";
import { getPublicCollectionProgress, getPublicCommunity, getRecurringOpenedPeriodDates } from "@kolekto/db";
import { CollectionView } from "../../../../../[communitySlug]/[collectionSlug]/CollectionView.tsx";
import { PreviewFrame } from "./PreviewFrame.tsx";
import { requireCallerContext } from "../../../../../../lib/caller.ts";
import { getCommunityAccess, hasPermission } from "../../../../../../lib/permissions.ts";
import { createClient } from "../../../../../../lib/supabase/server.ts";

/**
 * Preview as a contributor (M7.5 part B).
 *
 * The organiser's question is "what will people actually see?", and the only
 * answer worth giving is the real thing — so this renders `CollectionView`,
 * the same component the published page renders, from the draft's own rows.
 * A summary that lists the fields back would drift from the page within a
 * milestone; this cannot, because there is only one of it.
 *
 * Two deliberate differences from the live page:
 *
 *   · It reads through the officer's own session (RLS scopes it to
 *     communities they hold a role in) rather than `app.get_public_collection`,
 *     because a draft is invisible to that function on purpose — a draft has
 *     no public face yet, which is the whole reason a preview exists.
 *   · `mode="preview"` renders the contribution step as a description of what
 *     will be asked instead of a working form. Submitting a preview would be
 *     the organiser contributing to their own collection, and in a later
 *     phase a payment attempt against it.
 */

export const metadata = { title: "Preview" };

export default async function CollectionPreviewPage({
  params,
}: {
  params: Promise<{ slug: string; collectionSlug: string }>;
}) {
  const { slug, collectionSlug } = await params;
  const supabase = await createClient();

  const { data: community } = await supabase.from("communities").select("*").eq("slug", slug).maybeSingle();
  if (!community) notFound();

  const { data: collection } = await supabase
    .from("collections")
    .select("*")
    .eq("community_id", community.id)
    .eq("slug", collectionSlug)
    .maybeSingle();
  if (!collection) notFound();

  // Previewing is reading your own draft. `collection.draft` is the permission
  // that lets someone see and shape one, so it is the permission that lets
  // them look at it as a contributor would.
  const access = await getCommunityAccess(community.id);
  if (!hasPermission(access, "collection.draft")) notFound();

  const isFundraiser = collection.category === "fundraiser";
  const isRecurring = collection.schedule === "recurring";
  const [{ data: tiers }, { data: items }, { data: fields }, { data: recurrence }, { data: images }, progress, opened, publicCommunity] = await Promise.all([
    supabase.from("collection_tiers").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_items").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_fields").select("*").eq("collection_id", collection.id).order("sort_order"),
    supabase.from("collection_recurrences").select("*").eq("collection_id", collection.id).maybeSingle(),
    isFundraiser
      ? supabase.from("collection_images").select("url").eq("collection_id", collection.id).order("sort_order")
      : Promise.resolve({ data: [] as { url: string }[] }),
    // Published fundraisers show their real progress; a draft shows the goal at zero.
    isFundraiser && collection.status !== "draft" ? getPublicCollectionProgress(collection.id) : Promise.resolve(null),
    // The same opened-period dates the public page names (one SQL definition),
    // so an edited plan never changes an opened period's due date here either.
    // A draft has no opened periods: the plan decides, as on the public page.
    isRecurring
      ? requireCallerContext().then((caller) => getRecurringOpenedPeriodDates(caller, collection.id))
      : Promise.resolve({ nextOpenDueOn: null, lastOpenedOn: null }),
    // The same public read the live page uses: contact details only when the community page is published.
    getPublicCommunity(slug),
  ]);

  const kobo = (value: number | null): string | null => (value === null ? null : String(value));

  return (
    <PreviewFrame hostHref={`/c/${slug}/collections/${collectionSlug}`} isDraft={collection.status === "draft"}>
      <CollectionView
        mode="preview"
        gallery={(images ?? []).map((image: { url: string }) => image.url)}
        allowAnonymous={Boolean(collection.allow_anonymous)}
        progress={
          progress
            ? {
                raisedKobo: progress.raised_kobo,
                contributionCount: progress.contribution_count,
                targetKobo: progress.target_kobo,
                showProgressBar: progress.show_progress_bar,
              }
            : null
        }
        communitySlug={slug}
        collectionSlug={collectionSlug}
        community={{
          slug,
          name: community.name,
          logoUrl: community.is_personal ? null : community.logo_url,
          verified: community.verification_status === "verified",
          publicPage: publicCommunity
            ? {
                email: publicCommunity.contact_email,
                phoneE164: publicCommunity.contact_phone_e164,
                whatsappE164: publicCommunity.contact_whatsapp_e164,
              }
            : null,
        }}
        collection={{
          collection_id: collection.id,
          collection_name: collection.name,
          description: collection.description,
          cover_image_url: collection.cover_image_url,
          category: collection.category,
          audience_mode: collection.audience_mode,
          amount_model: collection.amount_model,
          schedule: collection.schedule,
          fixed_amount_kobo: kobo(collection.fixed_amount_kobo),
          min_amount_kobo: kobo(collection.min_amount_kobo),
          max_amount_kobo: kobo(collection.max_amount_kobo),
          target_amount_kobo: kobo(collection.target_amount_kobo),
          suggested_amounts_kobo: (collection.suggested_amounts_kobo ?? []).map((amount: number) => String(amount)),
          deadline_at: collection.deadline_at,
          starts_at: collection.starts_at,
          event_starts_at: collection.event_starts_at,
          venue: collection.venue,
          collect_attendee_details: collection.collect_attendee_details,
          story_what: collection.story_what,
          story_why: collection.story_why,
          story_impact: collection.story_impact,
          // A draft has no contributor-facing status of its own; it previews
          // as the page it will become.
          status: collection.status === "draft" ? "active" : (collection.status as "scheduled" | "active" | "paused" | "closed"),
          thank_you_message: collection.thank_you_message,
          community_name: community.name,
          community_verified: community.verification_status,
          recurrence_frequency: recurrence?.frequency ?? null,
          recurrence_interval: recurrence?.interval_count ?? null,
          recurrence_due_after_days: recurrence?.due_after_days ?? null,
          recurrence_starts_on: recurrence?.starts_on ?? null,
          recurrence_ends_on: recurrence?.ends_on ?? null,
          recurrence_period_count: recurrence?.period_count ?? null,
          recurrence_next_open_due_on: opened.nextOpenDueOn,
          recurrence_last_opened_on: opened.lastOpenedOn,
        }}
        tiers={(tiers ?? []).map((tier) => ({
          id: tier.id,
          name: tier.name,
          description: tier.description,
          price_kobo: String(tier.price_kobo),
          quantity_limit: tier.quantity_limit,
          per_order_limit: tier.per_order_limit,
        }))}
        items={(items ?? []).map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description,
          price_kobo: String(item.price_kobo),
          quantity_available: item.quantity_available,
          max_per_order: item.max_per_order,
          image_url: item.image_url,
        }))}
        fields={(fields ?? []).map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
          options: field.options,
          required: field.required,
        }))}
      />
    </PreviewFrame>
  );
}
