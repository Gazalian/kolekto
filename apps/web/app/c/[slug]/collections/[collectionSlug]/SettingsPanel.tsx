"use client";

import type {
  Collection,
  CollectionCycleRow,
  CollectionField,
  CollectionItem,
  CollectionRecurrence,
  CollectionTier,
} from "@kolekto/db";
import { Banner, Button, Card, CardBody, Dialog, SelectField, TextAreaField, TextField } from "@kolekto/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  deleteDraftCollectionAction,
  setCollectionActivityVisibilityAction,
  setCollectionEventAction,
  setCollectionFeeModeAction,
  setCollectionFieldsAction,
  setCollectionItemsAction,
  setCollectionStoryAction,
  setCollectionSuggestedAmountsAction,
  setCollectionTiersAction,
  updateCollectionAction,
} from "../actions.ts";
import { AmountField } from "../AmountField.tsx";
import { CoverUploader } from "../CoverUploader.tsx";
import { GalleryEditor } from "../GalleryEditor.tsx";
import { EventEditor, type EventDraft } from "../EventEditor.tsx";
import { FeeConfigurator, type FeeBearerChoice } from "../FeeConfigurator.tsx";
import { feePreviewRows, flowFor, flowHas, flowKeyFor } from "../new/flows.ts";
import type { OptionStock } from "../option-stock.ts";
import { ItemsEditor, itemsToPayload, type ItemDraft } from "../ItemsEditor.tsx";
import { RecurringPlanSettings } from "./RecurringPlanSettings.tsx";
import { DESCRIPTION_MAX_LENGTH } from "../new/readiness.ts";
import { RichTextField } from "../../../../../components/RichTextField.tsx";
import { StoryEditor, type StoryDraft } from "../StoryEditor.tsx";
import { SuggestedAmountsEditor } from "../SuggestedAmountsEditor.tsx";
import { QuestionsEditor, questionsToFields, type QuestionDraft } from "../QuestionsEditor.tsx";
import { TiersEditor, type TierDraft } from "../TiersEditor.tsx";
import { dateInputFromTimestamp } from "../collection-dates.ts";

/** A `datetime-local` input needs "YYYY-MM-DDTHH:mm" in local time, which is not what a timestamptz round-trips to. */
function toLocalInput(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/**
 * Kobo back into the naira text an amount field holds, without losing the
 * kobo: 500050 is "5000.50", not "5000". Truncating here would mean a form
 * that silently reduces an amount every time someone opens it and saves.
 */
function nairaFromKobo(value: number | null): string {
  if (value === null) return "";
  const total = BigInt(value);
  const whole = total / 100n;
  const remainder = total % 100n;
  return remainder === 0n ? whole.toString() : `${whole}.${remainder.toString().padStart(2, "0")}`;
}

/** One tier's or item's sold and held units, keyed by its id (20261213100000). */
export interface OptionStockView extends OptionStock {
  readonly id: string;
}

/**
 * After a whole-list save, the ids the rows now hold (in display order) are
 * written back into the drafts, so a row added on this screen is updated — not
 * created again — the next time it is saved (ADR 0010).
 */
function withSavedIds<T extends { id?: string | undefined }>(drafts: T[], savedIds: string[] | undefined): T[] {
  if (!savedIds || savedIds.length !== drafts.length) return drafts;
  return drafts.map((draft, index) => ({ ...draft, id: savedIds[index] }));
}

export function SettingsPanel({
  slug,
  collection,
  tiers,
  fields,
  items,
  recurrence,
  cycles,
  canEdit,
  canChangeAmount = false,
  galleryUrls = [],
  optionStock = [],
}: {
  /** Sold and held units per tier or item. Empty on a draft. */
  optionStock?: OptionStockView[];
  /** collection.change_amount (second approver for a recurring plan's amount). */
  canChangeAmount?: boolean;
  /** A fundraiser's saved gallery, in order. Empty before one is saved (the cover then stands alone). */
  galleryUrls?: string[];
  slug: string;
  collection: Collection;
  tiers: CollectionTier[];
  fields: CollectionField[];
  items: CollectionItem[];
  recurrence: CollectionRecurrence | null;
  cycles: CollectionCycleRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const isDraft = collection.status === "draft";
  const isFinished = collection.status === "closed" || collection.status === "archived";

  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description ?? "");
  // Opening and closing are Lagos calendar dates (D-29): a date, no time.
  const [deadlineAt, setDeadlineAt] = useState(dateInputFromTimestamp(collection.deadline_at));
  const [startsAt, setStartsAt] = useState(dateInputFromTimestamp(collection.starts_at));
  const [visibility, setVisibility] = useState(collection.visibility);
  const [fixedAmount, setFixedAmount] = useState(nairaFromKobo(collection.fixed_amount_kobo));
  const [minAmount, setMinAmount] = useState(nairaFromKobo(collection.min_amount_kobo));
  const [maxAmount, setMaxAmount] = useState(nairaFromKobo(collection.max_amount_kobo));
  const [targetAmount, setTargetAmount] = useState(nairaFromKobo(collection.target_amount_kobo));
  const [thankYouMessage, setThankYouMessage] = useState(collection.thank_you_message ?? "");
  const isFundraiser = collection.category === "fundraiser";
  const [allowAnonymous, setAllowAnonymous] = useState(collection.allow_anonymous);
  const [showActivity, setShowActivity] = useState(
    (collection.display_options as Record<string, unknown> | null)?.show_recent_contributors === true,
  );

  const [tierDrafts, setTierDrafts] = useState<TierDraft[]>(
    tiers.map((tier) => ({
      id: tier.id,
      name: tier.name,
      description: tier.description ?? "",
      price: nairaFromKobo(tier.price_kobo),
      quantityLimit: tier.quantity_limit === null ? "" : String(tier.quantity_limit),
      perOrderLimit: tier.per_order_limit === null ? "" : String(tier.per_order_limit),
      codePrefix: tier.code_prefix ?? "",
      hidden: tier.hidden,
    })),
  );
  const [questionDrafts, setQuestionDrafts] = useState<QuestionDraft[]>(
    fields.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      options: (field.options ?? []).join(", "),
      required: field.required,
    })),
  );

  const [itemDrafts, setItemDrafts] = useState<ItemDraft[]>(
    items.map((item) => ({
      id: item.id,
      name: item.name,
      description: item.description ?? "",
      price: nairaFromKobo(item.price_kobo),
      quantityAvailable: item.quantity_available === null ? "" : String(item.quantity_available),
      maxPerOrder: item.max_per_order === null ? "" : String(item.max_per_order),
      imageUrl: item.image_url ?? undefined,
      hidden: item.hidden,
    })),
  );
  const [eventDraft, setEventDraft] = useState<EventDraft>({
    startsAt: toLocalInput(collection.event_starts_at),
    endsAt: toLocalInput(collection.event_ends_at),
    venue: collection.venue ?? "",
    collectAttendeeDetails: collection.collect_attendee_details,
  });
  const [suggestedAmounts, setSuggestedAmounts] = useState<string[]>(
    collection.suggested_amounts_kobo.map((amount) => nairaFromKobo(amount)),
  );
  const [storyDraft, setStoryDraft] = useState<StoryDraft>({
    what: collection.story_what ?? "",
    why: collection.story_why ?? "",
    impact: collection.story_impact ?? "",
  });

  const [feeBearer, setFeeBearer] = useState<FeeBearerChoice>(collection.fee_mode as FeeBearerChoice);

  // The creation flow this collection came from (derived, never stored —
  // ADR 0013), so Settings uses the same words and the same fee examples.
  const flow = flowFor(flowKeyFor(collection));
  const tierVocabulary = flowHas(flow, "tickets") ? "ticket" : flowHas(flow, "packages") ? "package" : "option";
  const stockById = Object.fromEntries(optionStock.map((row) => [row.id, { sold: row.sold, held: row.held }]));
  // A saved row's price on a published collection needs collection.change_amount.
  const priceLocked = !isDraft && !canChangeAmount;

  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [isPending, startTransition] = useTransition();

  if (!canEdit) {
    return (
      <Card>
        <CardBody>
          <p className="text-sm text-[var(--color-text-muted)]">
            You can view this collection but not change it. Editing needs the collection.draft permission.
          </p>
        </CardBody>
      </Card>
    );
  }

  /** Every panel below saves the same way: run the action, say what happened, and re-read the row rather than trusting the form. */
  function save(successText: string, run: () => Promise<{ error?: string }>): void {
    setMessage(null);
    startTransition(async () => {
      const result = await run();
      setMessage(result.error ? { tone: "danger", text: result.error } : { tone: "success", text: successText });
      if (!result.error) router.refresh();
    });
  }

  function saveDetails(): void {
    setMessage(null);
    startTransition(async () => {
      const result = await updateCollectionAction(slug, collection.slug, {
        collectionId: collection.id,
        name,
        description: description || undefined,
        category: collection.category,
        amountModel: collection.amount_model,
        participationMode: collection.participation_mode,
        paymentPlan: collection.payment_plan,
        fixedAmount: isDraft ? fixedAmount : nairaFromKobo(collection.fixed_amount_kobo),
        // 20261213100000: open min/max may change after publication with
        // collection.change_amount (the database checks it); the fixed amount
        // stays as published.
        minAmount,
        maxAmount,
        targetAmount,
        startsAt,
        deadlineAt,
        visibility,
        allowNonMembers: collection.allow_non_members,
        allowAnonymous: isFundraiser ? allowAnonymous : collection.allow_anonymous,
        thankYouMessage: thankYouMessage || undefined,
      });
      if (!result.error && isFundraiser) {
        const shown = await setCollectionActivityVisibilityAction(slug, collection.slug, {
          collectionId: collection.id,
          show: showActivity,
        });
        if (shown.error) {
          setMessage({ tone: "danger", text: `Saved, except whether recent donations are shown: ${shown.error}` });
          router.refresh();
          return;
        }
      }
      setMessage(
        result.error ? { tone: "danger", text: result.error } : { tone: "success", text: "Saved." },
      );
      if (!result.error) router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {!isDraft && !isFinished && collection.schedule !== "recurring" && (
        <Banner tone="info">
          This collection is published. You can still change everything you set up when you created it. Changes apply
          to new payments only: payments already made keep their amounts, fees and what they bought. The one thing that
          stays fixed is a single amount everyone pays.
        </Banner>
      )}
      {!isDraft && !isFinished && collection.schedule === "recurring" && (
        <Banner tone="info">
          This plan is published. Its wording and visibility can still be changed here, and its amount, due date,
          grace and end under “The plan” — those apply to periods that have not opened yet.
        </Banner>
      )}
      {isFinished && (
        <Banner tone="info">A {collection.status} collection is a record. It can be read but not edited.</Banner>
      )}

      {message && <Banner tone={message.tone}>{message.text}</Banner>}

      <Card>
        <CardBody className="flex flex-col gap-4">
          <h2 className="text-sm font-semibold text-[var(--color-text)]">Details</h2>
          <TextField label="Name" value={name} disabled={isFinished} onChange={(event) => setName(event.target.value)} />
          <RichTextField
            label="What this is for"
            hint="Optional. Shown on the collection page."
            maxLength={DESCRIPTION_MAX_LENGTH}
            value={description}
            disabled={isFinished}
            onChange={setDescription}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Opens"
              type="date"
              hint="Optional. From the start of this day, Lagos time."
              value={startsAt}
              disabled={isFinished}
              onChange={(event) => setStartsAt(event.target.value)}
            />
            <TextField
              label="Closes"
              type="date"
              hint="Optional. Open through the end of this day, Lagos time."
              min={startsAt || undefined}
              {...(startsAt && deadlineAt && deadlineAt < startsAt ? { error: "Must be on or after the opening date." } : {})}
              value={deadlineAt}
              disabled={isFinished}
              onChange={(event) => setDeadlineAt(event.target.value)}
            />
          </div>

          {/* A published plan's amount is changed under "The plan", with a second approver. */}
          {collection.amount_model === "fixed" && (isDraft || collection.schedule !== "recurring") && (
            <AmountField
              label="Amount each person pays"
              value={fixedAmount}
              disabled={!isDraft}
              {...(!isDraft
                ? { hint: "Fixed once published: members' obligations were set at this amount." }
                : {})}
              onValueChange={setFixedAmount}
            />
          )}
          {collection.amount_model === "open_amount" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <AmountField
                label="Smallest contribution"
                value={minAmount}
                disabled={isFinished || priceLocked}
                {...(priceLocked ? { hint: "Changing this needs permission to change amounts." } : {})}
                onValueChange={setMinAmount}
              />
              <AmountField
                label="Largest contribution"
                value={maxAmount}
                disabled={isFinished || priceLocked}
                {...(priceLocked ? { hint: "Changing this needs permission to change amounts." } : {})}
                onValueChange={setMaxAmount}
              />
            </div>
          )}

          <AmountField
            label="Target"
            hint="What the collection is working toward. Not an amount received."
            value={targetAmount}
            disabled={isFinished}
            onValueChange={setTargetAmount}
          />

          <SelectField
            label="Visibility"
            value={visibility}
            disabled={isFinished}
            onChange={(event) => setVisibility(event.target.value as Collection["visibility"])}
          >
            <option value="unlisted">Link only</option>
            <option value="public">Listed publicly</option>
            {/* Members-only is not available yet (product doc F1.8 / Phase 2a): no public page or payment
                path serves it, so choosing it made the collection a 404. Shown only so a collection that
                already carries the value displays it; it cannot be newly chosen. */}
            {collection.visibility === "members_only" ? (
              <option value="members_only" disabled>
                Members only (not available yet)
              </option>
            ) : null}
          </SelectField>

          {isFundraiser && (
            <fieldset className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] p-3">
              <legend className="px-1 text-sm font-semibold text-[var(--color-text)]">On the campaign page</legend>
              <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={showActivity}
                  disabled={isFinished}
                  onChange={(event) => setShowActivity(event.target.checked)}
                />
                <span>
                  Show recent donations
                  <span className="block text-xs text-[var(--color-text-muted)]">
                    Amount and day of each gift, with the donor&apos;s first name and last initial or &ldquo;Anonymous&rdquo;.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm text-[var(--color-text)]">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  checked={allowAnonymous}
                  disabled={isFinished}
                  onChange={(event) => setAllowAnonymous(event.target.checked)}
                />
                <span>
                  Let donors give anonymously
                  <span className="block text-xs text-[var(--color-text-muted)]">
                    Their name is hidden from the public; the gift still counts and its amount still shows. You keep the
                    name in your records.
                  </span>
                </span>
              </label>
            </fieldset>
          )}

          <TextAreaField
            label="Thank-you message"
            hint="Shown to a contributor after they submit their details."
            value={thankYouMessage}
            disabled={isFinished}
            onChange={(event) => setThankYouMessage(event.target.value)}
          />

          {!isFinished && (
            <Button loading={isPending} onClick={saveDetails}>
              Save details
            </Button>
          )}
        </CardBody>
      </Card>

      {collection.amount_model === "tiers" && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">
                {tierVocabulary === "ticket" ? "Tickets" : tierVocabulary === "package" ? "Packages" : "Options"}
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                {isDraft
                  ? "Each one keeps its identity when you rename it, so a contributor who chose it still gets what they paid for."
                  : "Rename, describe, reprice, restock or add more. What has been bought stays exactly as it was bought, and a quantity cannot go below what has been sold."}
              </p>
            </div>

            <TiersEditor
              tiers={tierDrafts}
              onChange={setTierDrafts}
              disabled={isFinished}
              vocabulary={tierVocabulary}
              published={!isDraft}
              stock={stockById}
              priceLocked={priceLocked}
            />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() => {
                  setMessage(null);
                  startTransition(async () => {
                    const result = await setCollectionTiersAction(slug, collection.slug, {
                      collectionId: collection.id,
                      tiers: tierDrafts.map((tier, index) => ({
                        ...(tier.id ? { id: tier.id } : {}),
                        name: tier.name.trim(),
                        ...(tier.description?.trim() ? { description: tier.description.trim() } : {}),
                        price: tier.price.trim(),
                        ...(tier.quantityLimit?.trim() ? { quantityLimit: Number(tier.quantityLimit.trim()) } : {}),
                        ...(tier.perOrderLimit?.trim()
                          ? { perOrderLimit: Number(tier.perOrderLimit.trim()) }
                          : {}),
                        ...(tier.codePrefix?.trim() ? { codePrefix: tier.codePrefix.trim() } : {}),
                        ...(tier.hidden !== undefined ? { hidden: tier.hidden } : {}),
                        sortOrder: index,
                      })),
                    });
                    if (result.error) {
                      setMessage({ tone: "danger", text: result.error });
                      return;
                    }
                    // A row saved without an id is now a real row: carry its id
                    // back, or saving again would try to create it twice (ADR 0010).
                    setTierDrafts((drafts) => withSavedIds(drafts, result.savedIds));
                    setMessage({ tone: "success", text: "Saved." });
                    router.refresh();
                  });
                }}
              >
                Save {tierVocabulary === "ticket" ? "tickets" : tierVocabulary === "package" ? "packages" : "options"}
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      {collection.amount_model === "items" && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Items</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                {isDraft
                  ? "Each item keeps its identity when you rename it, so an order already placed still refers to the same thing."
                  : "Rename, describe, reprice, restock or add items. Orders already placed keep what they bought and what they paid."}
              </p>
            </div>

            <ItemsEditor
              items={itemDrafts}
              onChange={setItemDrafts}
              disabled={isFinished}
              slug={slug}
              collectionSlug={collection.slug}
              collectionId={collection.id}
              published={!isDraft}
              stock={stockById}
              priceLocked={priceLocked}
            />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() => {
                  setMessage(null);
                  startTransition(async () => {
                    const result = await setCollectionItemsAction(slug, collection.slug, {
                      collectionId: collection.id,
                      items: itemsToPayload(itemDrafts),
                    });
                    if (result.error) {
                      setMessage({ tone: "danger", text: result.error });
                      return;
                    }
                    setItemDrafts((drafts) => withSavedIds(drafts, result.savedIds));
                    setMessage({ tone: "success", text: "Items saved." });
                    router.refresh();
                  });
                }}
              >
                Save items
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      {collection.category === "event" && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">The event</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                When and where it happens. Separate from the dates above, which are when this collection sells tickets.
              </p>
            </div>
            <EventEditor event={eventDraft} onChange={setEventDraft} disabled={isFinished} />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() =>
                  save("Event details saved.", () =>
                    setCollectionEventAction(slug, collection.slug, {
                      collectionId: collection.id,
                      eventStartsAt: eventDraft.startsAt,
                      eventEndsAt: eventDraft.endsAt,
                      venue: eventDraft.venue,
                      collectAttendeeDetails: eventDraft.collectAttendeeDetails,
                    }),
                  )
                }
              >
                Save event details
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      {collection.amount_model === "open_amount" && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Suggested amounts</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Shown as one-tap choices. A suggestion is not a price — contributors can still enter any amount you
                allow, which is why these can change after publication.
              </p>
            </div>
            <SuggestedAmountsEditor amounts={suggestedAmounts} onChange={setSuggestedAmounts} disabled={isFinished} />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() =>
                  save("Suggested amounts saved.", () =>
                    setCollectionSuggestedAmountsAction(slug, collection.slug, {
                      collectionId: collection.id,
                      amounts: suggestedAmounts.map((amount) => amount.trim()).filter((amount) => amount !== ""),
                    }),
                  )
                }
              >
                Save suggested amounts
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      {collection.category === "fundraiser" && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Your story</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Shown on the public page before the amount — a campaign with a clear story raises more than a bare
                target figure.
              </p>
            </div>
            <StoryEditor story={storyDraft} onChange={setStoryDraft} disabled={isFinished} />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() =>
                  save("Story saved.", () =>
                    setCollectionStoryAction(slug, collection.slug, {
                      collectionId: collection.id,
                      storyWhat: storyDraft.what,
                      storyWhy: storyDraft.why,
                      storyImpact: storyDraft.impact,
                    }),
                  )
                }
              >
                Save story
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      {collection.schedule === "recurring" && (
        <RecurringPlanSettings
          slug={slug}
          collection={collection}
          recurrence={recurrence}
          cycles={cycles}
          canChangeAmount={canChangeAmount}
        />
      )}

      <Card>
        <CardBody className="flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-text)]">{isFundraiser ? "Campaign photos" : "Flyer"}</h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              {isFundraiser
                ? "Shown as a gallery at the top of the campaign page. The first photo is the cover."
                : "An optional image at the top of the public page."}
            </p>
          </div>
          {isFundraiser ? (
            <GalleryEditor
              slug={slug}
              collectionSlug={collection.slug}
              collectionId={collection.id}
              initialUrls={galleryUrls.length > 0 ? galleryUrls : collection.cover_image_url ? [collection.cover_image_url] : []}
              disabled={isFinished}
            />
          ) : (
            <CoverUploader
              slug={slug}
              collectionSlug={collection.slug}
              collectionId={collection.id}
              coverImageUrl={collection.cover_image_url}
              disabled={isFinished}
            />
          )}
        </CardBody>
      </Card>

      {/* Session 87: a fundraiser asks no extra questions. One drafted before
          that rule may still carry some — it is offered their removal (it
          cannot be published with them), and nothing else. */}
      {isFundraiser && isDraft && fields.length > 0 && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Questions</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                A fundraiser asks donors no extra questions. This draft still has some from before, and it cannot be
                published until they are removed.
              </p>
            </div>
            <ul className="flex flex-col gap-1 text-sm text-[var(--color-text-muted)]">
              {fields.map((field) => (
                <li key={field.id}>{field.label}</li>
              ))}
            </ul>
            <Button
              variant="secondary"
              loading={isPending}
              onClick={() => {
                setMessage(null);
                startTransition(async () => {
                  const result = await setCollectionFieldsAction(slug, collection.slug, {
                    collectionId: collection.id,
                    fields: [],
                  });
                  setMessage(
                    result.error
                      ? { tone: "danger", text: result.error }
                      : { tone: "success", text: "Questions removed." },
                  );
                  if (!result.error) router.refresh();
                });
              }}
            >
              Remove these questions
            </Button>
          </CardBody>
        </Card>
      )}

      {/* A published fundraiser that kept questions from before session 87 shows
          them read-only: a fundraiser asks donors no extra questions. */}
      {isFundraiser && !isDraft && fields.length > 0 && (
        <Card>
          <CardBody className="flex flex-col gap-3">
            <h2 className="text-sm font-semibold text-[var(--color-text)]">Questions</h2>
            <ul className="flex flex-col gap-1 text-sm text-[var(--color-text-muted)]">
              {fields.map((field) => (
                <li key={field.id}>
                  {field.label}
                  {field.required && " (required)"}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      {!isFundraiser && (
        <Card>
          <CardBody className="flex flex-col gap-4">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text)]">Questions</h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                {isDraft
                  ? "Asked in addition to the contributor's name and contact details."
                  : "Reword, reorder or make a question optional, or add an optional one. Answers already given stay under their question, so a question that has answers cannot be removed or change type."}
              </p>
            </div>

            <QuestionsEditor
              questions={questionDrafts}
              onChange={setQuestionDrafts}
              disabled={isFinished}
              lockedKeys={isDraft ? [] : fields.map((field) => field.key)}
            />
            {!isFinished && (
              <Button
                variant="secondary"
                loading={isPending}
                onClick={() => {
                  setMessage(null);
                  const sent = questionsToFields(questionDrafts);
                  startTransition(async () => {
                    const result = await setCollectionFieldsAction(slug, collection.slug, {
                      collectionId: collection.id,
                      fields: sent,
                    });
                    if (result.error) {
                      setMessage({ tone: "danger", text: result.error });
                      return;
                    }
                    // Keep the keys just stored, so the next save updates these
                    // questions rather than adding them again.
                    setQuestionDrafts(
                      sent.map((field) => ({
                        key: field.key,
                        label: field.label,
                        type: field.type,
                        options: (field.options ?? []).join(", "),
                        required: field.required,
                      })),
                    );
                    setMessage({ tone: "success", text: "Questions saved." });
                    router.refresh();
                  });
                }}
              >
                Save questions
              </Button>
            )}
          </CardBody>
        </Card>
      )}

      <Card>
        <CardBody className="flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-text)]">Who pays the fees</h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              {isDraft
                ? "The same choice you made when creating it."
                : "Applies to payments started after you save. Payments already made keep the fees they were charged."}
            </p>
          </div>
          <FeeConfigurator
            bearer={feeBearer}
            onBearerChange={setFeeBearer}
            fixedBearer={isFundraiser}
            category={collection.category}
            contributionNoun={flow.vocabulary.contribution}
            amounts={feePreviewRows({ flow, fixedAmount, minAmount, suggestedAmounts, tiers: tierDrafts, items: itemDrafts })}
            maxExamples={1}
            disabled={isFinished}
          />
          {!isFinished && !isFundraiser && (
            <Button
              variant="secondary"
              loading={isPending}
              disabled={feeBearer === collection.fee_mode}
              onClick={() =>
                save("Who pays the fees saved.", () =>
                  setCollectionFeeModeAction(slug, collection.slug, { collectionId: collection.id, feeMode: feeBearer }),
                )
              }
            >
              Save who pays the fees
            </Button>
          )}
        </CardBody>
      </Card>

      {isDraft && (
        <Card>
          <CardBody className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-[var(--color-text)]">Discard this draft</p>
              <p className="text-xs text-[var(--color-text-muted)]">
                Only a draft can be discarded. Once a collection is published it is closed or archived, never deleted.
              </p>
            </div>
            <Button variant="danger" onClick={() => setConfirmDiscard(true)}>
              Discard draft
            </Button>
          </CardBody>
        </Card>
      )}

      {confirmDiscard && (
        <Dialog
          open
          onClose={() => setConfirmDiscard(false)}
          title="Discard this draft?"
          description="This cannot be undone. Nothing has been published, so nothing is lost but the configuration on this screen."
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmDiscard(false)} disabled={isPending}>
              Keep it
            </Button>
            <Button
              variant="danger"
              loading={isPending}
              onClick={() =>
                startTransition(async () => {
                  const result = await deleteDraftCollectionAction(slug, collection.id);
                  if (result.error) {
                    setMessage({ tone: "danger", text: result.error });
                    setConfirmDiscard(false);
                  } else {
                    router.push(`/c/${slug}/collections`);
                  }
                })
              }
            >
              Discard draft
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
