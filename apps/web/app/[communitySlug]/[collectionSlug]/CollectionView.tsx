import { Banner, CollectionCover, Eyebrow, KolektoMark, Money } from "@kolekto/ui";
import type { CSSProperties, ReactNode } from "react";
import { isOpenForContributions, lagosCalendarDate, type ContributionWindowStatus } from "@kolekto/domain";
import Link from "next/link";
import { CommunityAvatar } from "../../../components/Avatar.tsx";
import { CommunityAttribution, type CommunityAttributionData } from "../../../components/CommunityAttribution.tsx";
import { ImageGallery, ZoomableImage } from "../../../components/ImageViewer.tsx";
import { naira } from "../../../lib/collection-display.ts";
import { donationPresets, quantityCeiling } from "../../../lib/fundraising.ts";
import { describePublicDue } from "../../../lib/recurring-due.ts";
import { RichText } from "../../../lib/rich-text.tsx";
import { ContributeForm } from "./ContributeForm.tsx";
import {
  DonationActivity,
  FundraiserProgress,
  type DonationActivityRow,
  type FundraiserProgressData,
} from "./FundraiserParts.tsx";
import { ProductCard } from "./ProductCard.tsx";

/**
 * The published collection, as a contributor reads it.
 *
 * Extracted from the public page so the organiser's preview can render the
 * same thing rather than a summary that drifts away from it (M7.5 part B).
 * There is one of these, and both callers use it:
 *
 *   /[communitySlug]/[collectionSlug]   the real page, `mode = "live"`
 *   /c/[slug]/collections/…/preview     the organiser's view, `mode = "preview"`
 *
 * The only difference between the two is the contribution form. In preview it
 * is not rendered, and a plain note stands in its place: a preview that could
 * submit would be a contribution the organiser made to their own collection,
 * and in a later phase a payment attempt. Everything above the form — the
 * cover, the framing sentence, the story, the event block, the description —
 * is the same component tree in both.
 */

export type CollectionViewMode = "live" | "preview";

export interface CollectionViewData {
  collection_id: string;
  collection_name: string;
  description: string | null;
  cover_image_url: string | null;
  category: string;
  audience_mode: "all_members" | "groups" | "selected_members" | "public";
  amount_model: "fixed" | "open_amount" | "tiers" | "per_member" | "items";
  schedule: "one_time" | "recurring";
  fixed_amount_kobo: string | null;
  min_amount_kobo: string | null;
  max_amount_kobo: string | null;
  target_amount_kobo: string | null;
  suggested_amounts_kobo: string[];
  deadline_at: Date | string | null;
  event_starts_at: Date | string | null;
  venue: string | null;
  collect_attendee_details: boolean;
  story_what: string | null;
  story_why: string | null;
  story_impact: string | null;
  /** "scheduled": published, opening on the Lagos date of . */
  status: "scheduled" | "active" | "paused" | "closed";
  /** When contributions open (00:00 Lagos on the opening date). Null = from publication. */
  starts_at?: Date | string | null;
  thank_you_message: string | null;
  community_name: string;
  community_verified: string;
  /** How often this repeats, on a recurring collection. Null everywhere else. */
  recurrence_frequency?: "weekly" | "monthly" | "quarterly" | "yearly" | null;
  recurrence_interval?: number | null;
  recurrence_due_after_days?: number | null;
  /** 20261204100300: the plan's first period start, end date and period count (Lagos `YYYY-MM-DD`). */
  recurrence_starts_on?: string | null;
  recurrence_ends_on?: string | null;
  recurrence_period_count?: number | null;
  recurrence_next_open_due_on?: string | null;
  recurrence_last_opened_on?: string | null;
}

export interface CollectionViewTier {
  id: string;
  name: string;
  description: string | null;
  price_kobo: string;
  quantity_limit: number | null;
  per_order_limit: number | null;
  /** Left right now (app.get_public_collection_stock); absent = use quantity_limit. */
  remaining?: number | null;
}

export interface CollectionViewItem {
  id: string;
  name: string;
  description: string | null;
  price_kobo: string;
  quantity_available: number | null;
  max_per_order: number | null;
  image_url: string | null;
  /** Left right now (app.get_public_collection_stock); absent = use quantity_available. */
  remaining?: number | null;
}

export interface CollectionViewField {
  key: string;
  label: string;
  type: "text" | "number" | "single_select" | "date";
  options: string[] | null;
  required: boolean;
}

/**
 * "every month", "every 2 weeks". Written out rather than shown as
 * "monthly × 2", which is a database row read aloud.
 */
/** A stored instant as the Lagos calendar day a person chose: "5 December 2026". */
function lagosDay(value: Date | string): string {
  return new Date(value).toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
}

/**
 * Whether contributions are open by date (D-29), the same rule the payment
 * start enforces in the database. A row whose dates cannot describe a window
 * is treated as open here: the database still decides at payment time.
 */
function windowFor(collection: CollectionViewData, now: Date): ContributionWindowStatus {
  try {
    return isOpenForContributions(
      collection.starts_at ? lagosCalendarDate(new Date(collection.starts_at)) : null,
      collection.deadline_at ? lagosCalendarDate(new Date(collection.deadline_at)) : null,
      now,
    );
  } catch {
    return { open: true };
  }
}

function everyHowOften(collection: CollectionViewData): string {
  const interval = collection.recurrence_interval ?? 1;
  const unit = { weekly: "week", monthly: "month", quarterly: "quarter", yearly: "year" }[
    collection.recurrence_frequency ?? "monthly"
  ];
  return interval > 1 ? `every ${interval} ${unit}s` : `every ${unit}`;
}

export function CollectionView({
  mode,
  communitySlug,
  collectionSlug,
  collection,
  tiers,
  items,
  fields,
  paymentEnabled = false,
  gallery = [],
  progress = null,
  activity = null,
  allowAnonymous = false,
  community = null,
}: {
  mode: CollectionViewMode;
  communitySlug: string;
  collectionSlug: string;
  collection: CollectionViewData;
  tiers: CollectionViewTier[];
  items: CollectionViewItem[];
  fields: CollectionViewField[];
  /**
   * Whether online checkout can start for this environment. Threaded in
   * from the server page so the contribution form can tell the contributor
   * up front — before they start filling in details — whether they are
   * about to pay online or be contacted by the organiser.
   *
   * Defaults to false so a preview or a caller that does not know (and
   * therefore cannot promise online payment) renders the safer copy.
   */
  paymentEnabled?: boolean;
  /** A fundraiser's gallery, in order (the first is the cover). Empty = use the cover alone. */
  gallery?: string[];
  /** A fundraiser's progress, from applied contributions only. Null when there is none to show. */
  progress?: FundraiserProgressData | null;
  /** A fundraiser's recent donations, when the host lists them. Null = not listed. */
  activity?: DonationActivityRow[] | null;
  /** The host lets fundraiser donors stay anonymous on the public page. */
  allowAnonymous?: boolean;
  /**
   * 20261207100000: the community this collection belongs to, read live from
   * its record. Null falls back to the name alone (initials avatar).
   */
  community?: CommunityAttributionData | null;
}) {
  const now = new Date();
  const deadline = collection.deadline_at ? new Date(collection.deadline_at) : null;
  const opensAt = collection.starts_at ? new Date(collection.starts_at) : null;
  // Read once per render on the server: whether today, in Lagos, is inside
  // the collection's dates. The form is offered only when it is.
  const dateWindow = windowFor(collection, now);
  const upcoming = collection.status === "scheduled" || (!dateWindow.open && dateWindow.reason === "not_yet_open");
  const endedByDate = collection.status === "active" && !dateWindow.open && dateWindow.reason === "closed";
  // A recurring plan's due rule and next due date, as Lagos calendar dates.
  // No next date is offered once the collection has closed.
  const recurringDue =
    collection.schedule === "recurring" && typeof collection.recurrence_due_after_days === "number"
      ? describePublicDue(
          {
            frequency: collection.recurrence_frequency,
            interval: collection.recurrence_interval,
            dueAfterDays: collection.recurrence_due_after_days,
            startsOn: collection.recurrence_starts_on,
            endsOn: collection.recurrence_ends_on,
            periodCount: collection.recurrence_period_count,
            nextOpenDueOn: collection.recurrence_next_open_due_on,
            lastOpenedOn: collection.recurrence_last_opened_on,
          },
          lagosCalendarDate(now),
        )
      : null;
  const acceptsContributions = collection.status === "active" && dateWindow.open;
  // When the event is, which is a different date from when the collection stops
  // selling tickets for it.
  const eventStart = collection.event_starts_at ? new Date(collection.event_starts_at) : null;
  const isFundraiser = collection.category === "fundraiser";
  // A catalogue reads like a shop: products across the page, checkout beside.
  const storefront = collection.amount_model === "items";
  const images = gallery.length > 0 ? gallery : collection.cover_image_url ? [collection.cover_image_url] : [];

  // One-tap amounts: the host's own, else (fundraisers) ₦5k–₦100k within the range.
  const presets = donationPresets({
    hostSuggestionsKobo: collection.suggested_amounts_kobo.map((amount) => BigInt(amount)),
    minKobo: collection.min_amount_kobo ? BigInt(collection.min_amount_kobo) : null,
    maxKobo: collection.max_amount_kobo ? BigInt(collection.max_amount_kobo) : null,
    useDefaults: isFundraiser,
  });

  /**
   * One sentence naming what this collection is, in the vocabulary of its own
   * type. Deliberately not a badge or a colour — a contributor reads words.
   * A ticketed event and a fundraiser are left out: both already lead with
   * something better than a sentence (the event block, the story block).
   */
  const leadLine = (() => {
    if (collection.category === "event" || isFundraiser) return null;
    if (collection.schedule === "recurring") {
      return `A recurring charge, ${everyHowOften(collection)}. Each period is asked for separately — paying one does not settle the next.`;
    }
    if (collection.amount_model === "items") {
      return items.length === 1
        ? "An order. Choose how many you want."
        : `An order. ${items.length} items to choose from, each with its own quantity.`;
    }
    if (collection.amount_model === "tiers") {
      return tiers.length === 1 ? "One package to choose." : `${tiers.length} packages — choose the one that suits you.`;
    }
    if (collection.amount_model === "open_amount") return "Give what you can. You choose the amount.";
    if (collection.amount_model === "fixed") return "One set amount, the same for everyone.";
    return null;
  })();

  const contributeForm = (
    <ContributeForm
      communitySlug={communitySlug}
      collectionSlug={collectionSlug}
      audienceMode={collection.audience_mode}
      amountModel={collection.amount_model}
      allowMultipleTiers={collection.category === "event"}
      collectAttendeeDetails={collection.collect_attendee_details}
      fixedAmount={collection.fixed_amount_kobo ? naira(collection.fixed_amount_kobo) : null}
      minAmount={collection.min_amount_kobo ? naira(collection.min_amount_kobo) : null}
      maxAmount={collection.max_amount_kobo ? naira(collection.max_amount_kobo) : null}
      suggestedAmounts={presets.map((amount) => naira(amount))}
      tiers={tiers.map((tier) => ({
        id: tier.id,
        name: tier.name,
        description: tier.description,
        price: naira(tier.price_kobo),
        priceKobo: tier.price_kobo,
        quantityLimit: tier.quantity_limit,
        remaining: tier.remaining === undefined ? tier.quantity_limit : tier.remaining,
        perOrderLimit: tier.per_order_limit,
      }))}
      items={items.map((item) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        price: naira(item.price_kobo),
        priceKobo: item.price_kobo,
        quantityAvailable: item.quantity_available,
        remaining: item.remaining === undefined ? item.quantity_available : item.remaining,
        maxPerOrder: item.max_per_order,
        imageUrl: item.image_url,
      }))}
      fields={fields}
      thankYouMessage={collection.thank_you_message}
      organiser={collection.community_name}
      paymentEnabled={paymentEnabled}
      isFundraiser={isFundraiser}
      allowAnonymous={allowAnonymous}
      showActivity={activity !== null}
      storefront={storefront}
    />
  );

  const formCard =
    mode === "live" && acceptsContributions ? (
      <div
        id="contribute"
        className="k-rise scroll-mt-6 rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 shadow-[var(--shadow-md)] @md:p-6"
        style={{ "--k-i": 2 } as CSSProperties}
      >
        <div className="mb-5 flex items-center justify-between gap-3 border-b border-dashed border-[var(--color-border)] pb-4">
          <Eyebrow>{isFundraiser ? "Your donation" : storefront ? "Your order" : "Your contribution"}</Eyebrow>
          <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--color-text-muted)]">
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 text-[var(--color-primary)]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            Secure
          </span>
        </div>
        {contributeForm}
      </div>
    ) : null;

  // The preview shows what the contributor will be asked for without being
  // able to ask it. Submitting here would be the organiser contributing to
  // their own collection — and, once payments exist, a payment attempt.
  const previewCard =
    mode === "preview" ? (
      <PreviewContributionSummary
        amountModel={collection.amount_model}
        audienceMode={collection.audience_mode}
        collectAttendeeDetails={collection.collect_attendee_details}
        isEvent={collection.category === "event"}
        isFundraiser={isFundraiser}
        presets={presets.map((amount) => naira(amount))}
        allowAnonymous={allowAnonymous}
        tiers={tiers}
        items={items}
        fields={fields}
        organiser={collection.community_name}
      />
    ) : null;

  const banners: ReactNode = (
    <>
      {collection.status === "paused" && (
        <Banner tone="warning">
          {collection.community_name} has paused this collection. It is not accepting contributions right now.
        </Banner>
      )}
      {collection.status === "closed" && (
        <Banner tone="neutral">This collection is closed and is no longer accepting contributions.</Banner>
      )}
      {upcoming && (
        <Banner tone="info">
          {opensAt
            ? `This collection opens for contributions on ${lagosDay(opensAt)}. Come back then — the link stays the same.`
            : "This collection is not open for contributions yet."}
        </Banner>
      )}
      {endedByDate && deadline && (
        <Banner tone="neutral">
          This collection closed at the end of {lagosDay(deadline)} and is no longer accepting contributions.
        </Banner>
      )}
    </>
  );

  const trustFooter = (
    <footer className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] px-4 py-3 text-xs leading-5 text-[var(--color-text-muted)]">
      <KolektoMark size={20} title="" />
      <span>
        Collected by {collection.community_name} through Kolekto. Kolekto never asks for your card PIN or your bank
        password.
      </span>
    </footer>
  );

  // The name links to the community's page only when it is published, and
  // never from the organiser's preview (it would leave the preview).
  const communityHref = community?.publicPage && mode === "live" ? `/${community.slug}` : null;
  const whoIsAsking = (
    // Who is asking. A contributor's first question, so it is the first
    // thing on the page (section 19: WHO).
    <div className="flex items-center gap-2.5 text-sm text-[var(--color-text-muted)]">
      <CommunityAvatar name={collection.community_name} url={community?.logoUrl ?? null} className="h-8 w-8 text-xs" />
      {communityHref ? (
        <Link
          href={communityHref}
          className="rounded-[var(--radius-sm)] font-semibold text-[var(--color-text)] underline-offset-2 hover:underline focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        >
          {collection.community_name}
        </Link>
      ) : (
        <span className="font-semibold text-[var(--color-text)]">{collection.community_name}</span>
      )}
      {collection.community_verified === "verified" && (
        <span className="inline-flex items-center gap-1 rounded-[var(--radius-pill)] bg-[var(--color-success-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--color-success-text)]">
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m8.5 12.5 2.5 2.5 4.5-5" />
            <circle cx="12" cy="12" r="9" />
          </svg>
          Verified
        </span>
      )}
    </div>
  );

  // ── A fundraiser: its own page, built like a crowdfunding campaign ─────────
  if (isFundraiser) {
    const closesLabel = deadline
      ? `${endedByDate || collection.status === "closed" ? "Ended" : "Ends"} ${lagosDay(deadline)}`
      : upcoming && opensAt
        ? `Opens ${lagosDay(opensAt)}`
        : null;
    // Preview: no money exists yet, so the card shows the goal at zero.
    const shownProgress: FundraiserProgressData | null =
      progress ??
      (mode === "preview"
        ? {
            raisedKobo: "0",
            contributionCount: 0,
            targetKobo: collection.target_amount_kobo,
            showProgressBar: true,
          }
        : collection.target_amount_kobo
          ? { raisedKobo: null, contributionCount: null, targetKobo: collection.target_amount_kobo, showProgressBar: false }
          : null);
    const progressCard = shownProgress ? (
      <FundraiserProgress progress={shownProgress} closesLabel={closesLabel} ended={endedByDate || collection.status === "closed"} />
    ) : null;
    const hasStory = Boolean(collection.story_what || collection.story_why || collection.story_impact);

    return (
      <div className="@container w-full">
        <main className="mx-auto grid w-full max-w-6xl gap-6 px-4 pb-12 pt-4 sm:px-6 sm:pt-6 @4xl:grid-cols-[minmax(0,1fr)_400px] @4xl:items-start @4xl:gap-10">
          <div className="flex min-w-0 flex-col gap-6">
            {images.length > 0 ? (
              <div className="k-rise">
                <ImageGallery images={images} title={collection.collection_name} />
              </div>
            ) : (
              <div aria-hidden="true" className="k-rise h-40 overflow-hidden rounded-[var(--radius-xl)] shadow-[var(--shadow-sm)] @2xl:h-56">
                <CollectionCover category={collection.category} />
              </div>
            )}

            <header className="k-rise flex flex-col gap-3" style={{ "--k-i": 1 } as CSSProperties}>
              {whoIsAsking}
              <h1 className="text-[30px] font-extrabold leading-[1.08] tracking-[-0.04em] text-[var(--color-text)] @2xl:text-[42px]">
                {collection.collection_name}
              </h1>
              {collection.description && (
                <RichText source={collection.description} className="text-[16px] leading-7 text-[var(--color-text-muted)]" />
              )}
              <p className="text-sm text-[var(--color-text-muted)]">
                {collection.audience_mode === "public"
                  ? "Anyone with this link can donate — no account or membership needed."
                  : `For members of ${collection.community_name}. You will be asked for your membership ID.`}
              </p>
            </header>

            {/* Phone: the progress and the way to give sit right under the
                title, before the story — the two things a visitor came for. */}
            <div className="flex flex-col gap-3 @4xl:hidden">
              {progressCard}
              {formCard && (
                <a
                  href="#contribute"
                  className="inline-flex h-12 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-primary)] px-6 text-[16px] font-extrabold text-[var(--color-primary-fg)] shadow-[var(--shadow-md)] transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                >
                  Donate now
                </a>
              )}
            </div>

            {banners}

            {hasStory && (
              <section aria-labelledby="story-heading" className="flex flex-col gap-4">
                <h2 id="story-heading" className="text-[19px] font-extrabold tracking-[-0.02em] text-[var(--color-text)]">
                  The story
                </h2>
                {collection.story_what && (
                  <RichText source={collection.story_what} className="text-[17px] font-medium leading-7 text-[var(--color-text)]" />
                )}
                {collection.story_why && (
                  <RichText source={collection.story_why} className="text-[15px] leading-7 text-[var(--color-text-muted)]" />
                )}
                {collection.story_impact && (
                  <div className="relative overflow-hidden rounded-[var(--radius-lg)] bg-[var(--color-accent-bg)] px-5 py-4">
                    <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--color-accent-text)]">
                      What your gift funds
                    </p>
                    <RichText source={collection.story_impact} className="mt-1 text-[15px] leading-6 text-[var(--color-text)]" />
                  </div>
                )}
              </section>
            )}

            {activity !== null && (
              <DonationActivity rows={activity} totalCount={shownProgress?.contributionCount ?? null} now={now} />
            )}
            {mode === "preview" && activity === null && (
              <p className="rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border-strong)] px-4 py-3 text-sm text-[var(--color-text-muted)]">
                Recent donations are listed here once people give, if you choose to show them.
              </p>
            )}
          </div>

          <aside className="flex min-w-0 flex-col gap-4 @4xl:sticky @4xl:top-6">
            <div className="hidden @4xl:block">{progressCard}</div>
            {formCard}
            {previewCard}
            {community && <CommunityAttribution community={community} linkPage={mode === "live"} />}
            {trustFooter}
          </aside>
        </main>
      </div>
    );
  }

  return (
    // A container, not the viewport, decides the layout: the organiser's
    // preview renders this inside a 390 px phone frame on a desktop screen.
    <div className="@container w-full">
      <div className="mx-auto w-full max-w-5xl px-4 pt-4 sm:px-6 sm:pt-6">
        {collection.cover_image_url ? (
          // The whole flyer, whatever its shape: never cropped, tap to enlarge.
          <div className="k-rise rounded-[var(--radius-xl)] shadow-[var(--shadow-md)]">
            <ZoomableImage
              src={collection.cover_image_url}
              alt={collection.collection_name}
              className="h-56 w-full @2xl:h-96"
              rounded="rounded-[var(--radius-xl)]"
              eager
            />
          </div>
        ) : (
          // No flyer: the collection type's own cover drawing.
          <div aria-hidden="true" className="k-rise h-40 overflow-hidden rounded-[var(--radius-xl)] shadow-[var(--shadow-sm)] @2xl:h-56">
            <CollectionCover category={collection.category} />
          </div>
        )}
      </div>

      <main className="mx-auto grid w-full max-w-5xl gap-8 px-4 pb-12 pt-6 sm:px-6 @3xl:grid-cols-[minmax(0,1fr)_400px] @3xl:items-start @3xl:gap-10 @3xl:pt-8">
        <div className="flex min-w-0 flex-col gap-6">
          <header className="k-rise flex flex-col gap-4" style={{ "--k-i": 1 } as CSSProperties}>
            {whoIsAsking}

            <h1 className="text-[32px] font-extrabold leading-[1.05] tracking-[-0.04em] text-[var(--color-text)] @2xl:text-[44px]">
              {collection.collection_name}
            </h1>

            {/* WHO IS THIS FOR — answered before the contributor scrolls, because
                it decides whether they are about to be asked to find themselves. */}
            <p className="text-[15px] text-[var(--color-text-muted)]">
              {collection.audience_mode === "public"
                ? "Open to anyone with this link."
                : `For members of ${collection.community_name}. You will be asked for your membership ID.`}
            </p>

            {(collection.amount_model === "fixed" && collection.fixed_amount_kobo) || deadline || (upcoming && opensAt) || collection.target_amount_kobo ? (
              <div className="flex flex-wrap gap-2">
                {collection.amount_model === "fixed" && collection.fixed_amount_kobo && (
                  <span className="inline-flex items-center rounded-[var(--radius-pill)] bg-[var(--color-ink)] px-4 py-2 text-[var(--color-on-ink)]">
                    <Money value={naira(collection.fixed_amount_kobo)} size="md" weight="extrabold" />
                  </span>
                )}
                {deadline && (
                  <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text)]">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]" />
                    {endedByDate ? "Closed" : "Closes"} {lagosDay(deadline)}
                  </span>
                )}
                {upcoming && opensAt && (
                  <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text)]">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--color-info)]" />
                    Opens {lagosDay(opensAt)}
                  </span>
                )}
                {collection.target_amount_kobo && (
                  <span className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3.5 py-2 text-sm font-medium text-[var(--color-text)]">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--color-accent)]" />
                    Target: {naira(collection.target_amount_kobo)}
                  </span>
                )}
              </div>
            ) : null}
          </header>

          {/* §10/§25: what kind of thing this is, in its own terms, before the
              contributor reads anything else. */}
          {leadLine && (
            <p className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] px-4 py-3.5 text-[15px] font-semibold leading-6 text-[var(--color-text)]">
              <span aria-hidden="true" className="mt-2 h-[5px] w-4 shrink-0 -rotate-45 rounded-full bg-[var(--color-accent)]" />
              {leadLine}
            </p>
          )}

          {(eventStart || collection.venue) && (
            <div className="flex items-stretch overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)]">
              {eventStart && (
                <div className="flex w-20 shrink-0 flex-col items-center justify-center bg-[var(--color-ink)] py-3 text-[var(--color-on-ink)]">
                  <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-[var(--color-on-ink-muted)]">
                    {eventStart.toLocaleDateString(undefined, { month: "short" })}
                  </span>
                  <span className="text-[28px] font-extrabold leading-none tracking-[-0.04em]">{eventStart.getDate()}</span>
                </div>
              )}
              <div className="flex flex-col justify-center gap-1 px-4 py-3 text-sm">
                {eventStart && (
                  <p className="font-semibold text-[var(--color-text)]">
                    {eventStart.toLocaleString(undefined, {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </p>
                )}
                {collection.venue && <p className="text-[var(--color-text-muted)]">{collection.venue}</p>}
              </div>
            </div>
          )}

          {/* §V: a recurring collection has to answer "how often, how much, and
              by when" before anybody agrees to it. "This repeats" does not. */}
          {collection.schedule === "recurring" && (
            <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-border)] text-sm @md:grid-cols-3">
              <div className="flex flex-col gap-1 bg-[var(--color-surface)] px-4 py-3">
                <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--color-text-muted)]">How often</dt>
                <dd className="font-bold text-[var(--color-text)]">{everyHowOften(collection)}</dd>
              </div>
              {collection.fixed_amount_kobo && (
                <div className="flex flex-col gap-1 bg-[var(--color-surface)] px-4 py-3">
                  <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--color-text-muted)]">Each period</dt>
                  <dd className="font-bold text-[var(--color-text)]">{naira(collection.fixed_amount_kobo)}</dd>
                </div>
              )}
              {recurringDue && (
                <div className="flex flex-col gap-1 bg-[var(--color-surface)] px-4 py-3">
                  <dt className="font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--color-text-muted)]">Due</dt>
                  {/* A real date, not an offset: the rule and the next due date,
                      as Lagos calendar dates (20261204100300). */}
                  <dd className="font-bold text-[var(--color-text)]">{recurringDue.rule}</dd>
                  {recurringDue.next && !endedByDate && collection.status !== "closed" && (
                    <dd className="text-xs text-[var(--color-text-muted)]">Next payment due {recurringDue.next}</dd>
                  )}
                </div>
              )}
            </dl>
          )}

          {collection.description && (
            <RichText source={collection.description} className="text-[15px] leading-7 text-[var(--color-text-muted)]" />
          )}

          {banners}
        </div>

        <aside className="flex min-w-0 flex-col gap-4 @3xl:sticky @3xl:top-6">
          {!storefront && formCard}
          {!storefront && previewCard}
          {community && <CommunityAttribution community={community} linkPage={mode === "live"} />}
          {trustFooter}
        </aside>
      </main>

      {/* A catalogue: the shop spans the page, so every product is large
          enough to see, with the checkout beside it on a wide screen. */}
      {storefront && (formCard || previewCard) && (
        <section aria-label="Shop" className="mx-auto w-full max-w-5xl px-4 pb-12 sm:px-6">
          {formCard}
          {previewCard}
        </section>
      )}
    </div>
  );
}

/**
 * What the contribution step will ask for, shown rather than rendered as a
 * working form. Reads from the same configuration the live form reads, so a
 * tier added in the wizard shows up here and an item's stock reads the same.
 */
function PreviewContributionSummary({
  amountModel,
  audienceMode,
  collectAttendeeDetails,
  isEvent,
  isFundraiser,
  presets,
  allowAnonymous,
  tiers,
  items,
  fields,
  organiser,
}: {
  amountModel: CollectionViewData["amount_model"];
  audienceMode: CollectionViewData["audience_mode"];
  collectAttendeeDetails: boolean;
  isEvent: boolean;
  isFundraiser: boolean;
  presets: string[];
  allowAnonymous: boolean;
  tiers: CollectionViewTier[];
  items: CollectionViewItem[];
  fields: CollectionViewField[];
  organiser: string;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-[var(--radius-xl)] border border-dashed border-[var(--color-border-strong)] p-4">
      <div>
        <h2 className="text-sm font-semibold text-[var(--color-text)]">
          {isEvent
            ? "Which tickets?"
            : amountModel === "items"
              ? "What are you ordering?"
              : isFundraiser
                ? "Choose an amount"
                : "What contributors choose"}
        </h2>
        <p className="text-xs text-[var(--color-text-muted)]">
          This is the preview, so nothing here can be submitted. On the published page this is where a contributor
          chooses and continues.
        </p>
      </div>

      {audienceMode !== "public" && (
        <p className="text-sm text-[var(--color-text-muted)]">
          Contributors are asked to find themselves on {organiser}&apos;s list before anything else.
        </p>
      )}

      {amountModel === "items" && items.length > 0 && (
        <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
          {items.map((item) => (
            <ProductCard
              key={item.id}
              name={item.name}
              description={item.description}
              price={naira(item.price_kobo)}
              imageUrl={item.image_url}
              showImageSlot
              remaining={item.remaining === undefined ? item.quantity_available : item.remaining}
              perOrderLimit={item.max_per_order}
              ceiling={quantityCeiling(item.max_per_order, item.remaining === undefined ? item.quantity_available : item.remaining)}
              quantity={null}
            />
          ))}
        </div>
      )}

      {amountModel === "tiers" && tiers.length > 0 && (
        <div className="flex flex-col gap-3">
          {tiers.map((tier) => (
            <ProductCard
              key={tier.id}
              name={tier.name}
              description={tier.description}
              price={naira(tier.price_kobo)}
              imageUrl={null}
              showImageSlot={false}
              remaining={tier.remaining === undefined ? tier.quantity_limit : tier.remaining}
              perOrderLimit={tier.per_order_limit}
              ceiling={quantityCeiling(tier.per_order_limit, tier.remaining === undefined ? tier.quantity_limit : tier.remaining)}
              quantity={null}
            />
          ))}
        </div>
      )}

      {amountModel === "open_amount" && presets.length > 0 && (
        <div className="grid grid-cols-3 gap-2" aria-label="One-tap amounts">
          {presets.map((preset) => (
            <span
              key={preset}
              className="flex h-12 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[15px] font-bold tabular-nums text-[var(--color-text)]"
            >
              {preset}
            </span>
          ))}
        </div>
      )}
      {amountModel === "open_amount" && (
        <p className="text-sm text-[var(--color-text-muted)]">
          {presets.length > 0 ? "Contributors tap an amount or type their own." : "Contributors type their own amount."}
        </p>
      )}
      {isFundraiser && allowAnonymous && (
        <p className="text-sm text-[var(--color-text-muted)]">Donors may choose to give anonymously.</p>
      )}
      {amountModel === "fixed" && (
        <p className="text-sm text-[var(--color-text-muted)]">Everyone is asked for the amount shown above.</p>
      )}
      {amountModel === "per_member" && (
        <p className="text-sm text-[var(--color-text-muted)]">
          Each member is asked for the amount recorded against their own name.
        </p>
      )}

      {isEvent && collectAttendeeDetails && (
        <p className="text-sm text-[var(--color-text-muted)]">One attendee name is asked for per ticket bought.</p>
      )}

      <div>
        <p className="text-sm font-medium text-[var(--color-text)]">Contributors are asked for</p>
        <ul className="mt-1 list-inside list-disc text-sm text-[var(--color-text-muted)]">
          <li>Their name, and an email address or phone number</li>
          {fields.map((field) => (
            <li key={field.key}>
              {field.label}
              {field.required ? " (required)" : ""}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
