import {
  getPublicCollection,
  getPublicCollectionActivity,
  getPublicCollectionFields,
  getPublicCollectionImages,
  getPublicCollectionItems,
  getPublicCollectionProgress,
  getPublicCollectionStock,
  getPublicCollectionTiers,
  getPublicCommunity,
} from "@kolekto/db";
import { notFound } from "next/navigation";
import { isPaymentEnabled } from "../../../lib/payments/provider-factory.ts";
import { CollectionView } from "./CollectionView.tsx";
import { richTextSummary } from "../../../lib/rich-text.tsx";

/**
 * The published collection page — the one screen in Kolekto a contributor ever
 * sees, and the only anonymous surface in the product.
 *
 * It is rendered from `app.get_public_collection` and its two companions, which
 * return a whitelist of columns for published collections only (SEC-12). There
 * is no Supabase session here and no table read: `anon` holds SELECT on nothing
 * at all, by design. A draft, an unknown slug and a members-only collection are
 * all a 404, which is what keeps a link from confirming what exists.
 *
 * Money received is shown on a FUNDRAISER only (20261201100000): amount
 * raised, donation count and progress come from applied contributions — the
 * rule the target-reached check uses — and each honours the host's
 * `display_options`. Recent donations are listed only when the host turned
 * them on, and name a donor only when the donor chose to be named.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ communitySlug: string; collectionSlug: string }>;
}) {
  const { communitySlug, collectionSlug } = await params;
  const collection = await getPublicCollection(communitySlug, collectionSlug);
  if (!collection) return { title: "Not found" };
  return {
    title: `${collection.collection_name} · ${collection.community_name}`,
    // Stored as Markdown; a link preview or search snippet wants plain words.
    description: collection.description ? richTextSummary(collection.description, 200) : undefined,
  };
}

export default async function PublicCollectionPage({
  params,
}: {
  params: Promise<{ communitySlug: string; collectionSlug: string }>;
}) {
  const { communitySlug, collectionSlug } = await params;

  const collection = await getPublicCollection(communitySlug, collectionSlug);
  if (!collection) notFound();

  const isFundraiser = collection.category === "fundraiser";
  const sellsUnits = collection.amount_model === "tiers" || collection.amount_model === "items";
  const [tiers, items, fields, stock, gallery, progress, publicCommunity] = await Promise.all([
    collection.amount_model === "tiers" ? getPublicCollectionTiers(collection.collection_id) : Promise.resolve([]),
    collection.amount_model === "items" ? getPublicCollectionItems(collection.collection_id) : Promise.resolve([]),
    getPublicCollectionFields(collection.collection_id),
    sellsUnits ? getPublicCollectionStock(collection.collection_id) : Promise.resolve([]),
    isFundraiser ? getPublicCollectionImages(collection.collection_id) : Promise.resolve([]),
    isFundraiser ? getPublicCollectionProgress(collection.collection_id) : Promise.resolve(null),
    // 20261207100000: the community's contact details, read live from its
    // record — and only when it has PUBLISHED its page; otherwise null.
    getPublicCommunity(communitySlug),
  ]);
  const activity =
    progress?.show_activity === true ? await getPublicCollectionActivity(collection.collection_id, 10) : null;
  // What is left right now; a row is absent for an unlimited tier or item.
  const left = (id: string, configured: number | null): number | null => {
    const row = stock.find((entry) => entry.tier_id === id || entry.item_id === id);
    return row ? row.remaining : configured;
  };

  return (
    <CollectionView
      mode="live"
      communitySlug={communitySlug}
      collectionSlug={collectionSlug}
      collection={collection}
      paymentEnabled={isPaymentEnabled()}
      gallery={gallery}
      allowAnonymous={progress?.allow_anonymous ?? false}
      community={{
        slug: communitySlug,
        name: collection.community_name,
        logoUrl: collection.community_logo_url,
        verified: collection.community_verified === "verified",
        publicPage: publicCommunity
          ? {
              email: publicCommunity.contact_email,
              phoneE164: publicCommunity.contact_phone_e164,
              whatsappE164: publicCommunity.contact_whatsapp_e164,
            }
          : null,
      }}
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
      activity={
        activity
          ? activity.map((row) => ({
              displayName: row.display_name,
              amountKobo: row.amount_kobo,
              capturedAt: new Date(row.captured_at).toISOString(),
            }))
          : null
      }
      tiers={tiers.map((tier) => ({
        id: tier.tier_id,
        name: tier.name,
        description: tier.description,
        price_kobo: tier.price_kobo,
        quantity_limit: tier.quantity_limit,
        per_order_limit: tier.per_order_limit,
        remaining: left(tier.tier_id, tier.quantity_limit),
      }))}
      items={items.map((item) => ({
        id: item.item_id,
        name: item.name,
        description: item.description,
        price_kobo: item.price_kobo,
        quantity_available: item.quantity_available,
        max_per_order: item.max_per_order,
        image_url: item.image_url,
        remaining: left(item.item_id, item.quantity_available),
      }))}
      fields={fields.map((field) => ({
        key: field.key,
        label: field.label,
        type: field.type,
        options: field.options,
        required: field.required,
      }))}
    />
  );
}
