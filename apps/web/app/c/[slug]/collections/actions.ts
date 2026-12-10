"use server";

import { closingInstant, fromNaira, isCalendarDate, openingInstant } from "@kolekto/domain";
import {
  assignObligations,
  cancelObligation,
  createCollection,
  DatabaseError,
  deleteDraftCollection,
  exemptObligation,
  openCollectionCycle,
  openDueCollectionPeriods,
  setCollectionAudience,
  setCollectionDraftStep,
  setCollectionFeeMode,
  setCollectionActivityVisibility,
  setCollectionCover,
  setCollectionEvent,
  setCollectionGallery,
  setCollectionFields,
  setCollectionItems,
  setCollectionRecurrence,
  setCollectionStory,
  updateRecurringPlan,
  requestAmountChange,
  decideAmountChange,
  cancelAmountChange,
  listAmountChangeRequests,
  setCollectionSuggestedAmounts,
  setCollectionTiers,
  syncCollectionObligations,
  setItemHidden,
  setTierHidden,
  transitionCollectionStatus,
  publishCollection,
  sendCollectionPublishReminder,
  countCollectionAudience,
  getCollectionPublishProblems,
  type CollectionPublishProblem,
  countCollectionPublishRecipients,
  previewCollectionAnnouncementRecipients,
  announceCollectionUpdate,
  AnnouncementsUnavailableError,
  type AnnouncementCategory,
  type AnnouncementRecipientPreview,
  updateCollection,
  updateObligationAmount,
  waiveObligationAmount,
} from "@kolekto/db";
import {
  assignObligationsSchema,
  cancelObligationSchema,
  createCollectionSchema,
  exemptObligationSchema,
  setCollectionAudienceSchema,
  setCollectionEventSchema,
  setCollectionFieldsSchema,
  setCollectionItemsSchema,
  setCollectionRecurrenceSchema,
  recurringPlanTermsSchema,
  setCollectionStorySchema,
  setCollectionSuggestedAmountsSchema,
  setCollectionTiersSchema,
  syncObligationsSchema,
  transitionCollectionStatusSchema,
  publishCollectionSchema,
  sendCollectionPublishReminderSchema,
  announceCollectionUpdateSchema,
  updateCollectionSchema,
  updateObligationAmountSchema,
  waiveObligationSchema,
} from "@kolekto/validation";
import { revalidatePath } from "next/cache";
import { requireCallerContext } from "../../../../lib/caller.ts";
import { removeCollectionCover } from "../../../../lib/collection-cover.ts";
import {
  confirmCollectionImage,
  prepareCollectionImageUpload,
  sweepAbandonedGalleryUploads,
} from "../../../../lib/collection-image-upload.ts";
import type { CollectionImageKind } from "../../../../lib/collection-image-rules.ts";
import { removeItemImage, uploadItemImage } from "../../../../lib/item-image.ts";
import { getCommunityAccess, hasPermission } from "../../../../lib/permissions.ts";
import { classifySaveFailure, type SaveFailureCode } from "../../../../lib/save-result.ts";
import { createClient } from "../../../../lib/supabase/server.ts";

export interface ActionResult {
  error?: string;
  /**
   * What kind of failure `error` is (lib/save-result.ts), where the action
   * reports one. Absent on success and on actions not yet classified.
   */
  code?: SaveFailureCode;
  ok?: boolean;
  /**
   * For the writes that replace a whole list (tiers, items): the ids the rows
   * now hold, in display order. The creation wizard saves a step each time it
   * is completed, and a row sent with no id is a new row — so the client
   * carries these back into its drafts to keep identity stable across saves
   * (ADR 0010).
   */
  savedIds?: string[];
}

const MEMBERS_ONLY_UNAVAILABLE =
  "Members-only collections are not available yet. Choose “Link only” or “Listed publicly”.";

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof DatabaseError ? error.message : fallback;
}

/**
 * Naira text to kobo, in the one module allowed to do it (ADR 0003). Returns
 * `undefined` for an absent amount so an optional field stays optional rather
 * than becoming a zero someone later treats as a price.
 */
function toKobo(value: string | undefined): bigint | undefined {
  return value ? fromNaira(value) : undefined;
}

/**
 * D-29: opening and closing are Lagos calendar dates. A date-only value is
 * stored as 00:00 Lagos (opening) or 23:59:59 Lagos (closing) on that day, as
 * an explicit UTC instant — never left to whatever zone the database session
 * happens to run in. A date-time from an older caller passes through as it
 * always did.
 */
function openingFor(value: string | undefined): string | undefined {
  return value && isCalendarDate(value) ? openingInstant(value).toISOString() : value;
}
function closingFor(value: string | undefined): string | undefined {
  return value && isCalendarDate(value) ? closingInstant(value).toISOString() : value;
}

/**
 * A collection's category as the caller can read it (RLS), or null when they
 * cannot see it at all. Used only to refuse fundraiser-specific configuration
 * early with a clear sentence; the database re-checks every rule.
 */
async function categoryOf(collectionId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("collections").select("category").eq("id", collectionId).maybeSingle();
  return (data as { category: string } | null)?.category ?? null;
}

function revalidateCollection(slug: string, collectionSlug?: string): void {
  revalidatePath(`/c/${slug}/collections`);
  if (collectionSlug) revalidatePath(`/c/${slug}/collections/${collectionSlug}`);
}

export async function createCollectionAction(
  slug: string,
  input: unknown,
): Promise<
  ActionResult & { collectionId?: string; collectionSlug?: string | undefined; feeModeError?: string | undefined }
> {
  const parsed = createCollectionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again", code: "VALIDATION" };
  }

  // Optional: who bears the fees on the new collection. `app.create_collection`
  // copies the community's default; the wizard sends its own so the row
  // matches what the organiser is shown from the first save. Written here,
  // in the same request, rather than as a second round trip from the browser.
  const sentFeeMode =
    typeof input === "object" && input !== null && "feeMode" in input ? (input as { feeMode: unknown }).feeMode : undefined;
  if (sentFeeMode !== undefined && sentFeeMode !== "community_absorbs" && sentFeeMode !== "contributor_pays") {
    return { error: "Say who bears the fees", code: "VALIDATION" };
  }
  // Session 87: on a fundraiser the donor always pays the fees — whatever was
  // sent, and whatever the community's default. The database enforces the
  // same rule (20261206100000); this keeps the row right where it does not.
  const requestedFeeMode = parsed.data.category === "fundraiser" ? "contributor_pays" : sentFeeMode;

  const caller = await requireCallerContext();
  const data = parsed.data;

  // Members-only is not available yet (product doc F1.8): nothing can serve or
  // take payment for it. Refused here, not only hidden in the form.
  if (data.visibility === "members_only") return { error: MEMBERS_ONLY_UNAVAILABLE, code: "VALIDATION" };

  try {
    const collectionId = await createCollection(caller, {
      communityId: data.communityId,
      name: data.name,
      category: data.category,
      description: data.description,
      participationMode: data.participationMode,
      amountModel: data.amountModel,
      paymentPlan: data.paymentPlan,
      schedule: data.schedule,
      fixedAmountKobo: toKobo(data.fixedAmount),
      minAmountKobo: toKobo(data.minAmount),
      maxAmountKobo: toKobo(data.maxAmount),
      targetAmountKobo: toKobo(data.targetAmount),
      startsAt: openingFor(data.startsAt),
      deadlineAt: closingFor(data.deadlineAt),
      visibility: data.visibility,
      allowNonMembers: data.allowNonMembers,
      allowAnonymous: data.allowAnonymous,
      thankYouMessage: data.thankYouMessage,
    });

    // The slug is allocated by the database (it deduplicates within the
    // community), so the only way to know where the new collection lives is to
    // read it back. RLS scopes the read to this caller as usual.
    const supabase = await createClient();
    const { data: created } = await supabase.from("collections").select("slug").eq("id", collectionId).maybeSingle();

    // The collection exists either way; a fee mode that did not save is
    // reported beside it, not as a failed create.
    let feeModeError: string | undefined;
    if (requestedFeeMode) {
      try {
        await setCollectionFeeMode(caller, { collectionId, feeMode: requestedFeeMode });
      } catch (error) {
        feeModeError = messageFrom(error, "Could not save who pays the fees");
      }
    }

    revalidateCollection(slug);
    return { ok: true, collectionId, collectionSlug: created?.slug as string | undefined, feeModeError };
  } catch (error) {
    return classifySaveFailure(error, "Could not create the collection");
  }
}

export async function updateCollectionAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = updateCollectionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Check the form and try again", code: "VALIDATION" };
  }

  const caller = await requireCallerContext();
  const data = parsed.data;

  // A collection that already carries members_only may keep it; nothing may
  // newly choose it until the members-only journey exists (product doc F1.8).
  if (data.visibility === "members_only") {
    const supabase = await createClient();
    const { data: current } = await supabase
      .from("collections")
      .select("visibility")
      .eq("id", data.collectionId)
      .maybeSingle();
    if (current?.visibility !== "members_only") return { error: MEMBERS_ONLY_UNAVAILABLE, code: "VALIDATION" };
  }

  try {
    await updateCollection(caller, {
      collectionId: data.collectionId,
      name: data.name,
      category: data.category,
      description: data.description,
      amountModel: data.amountModel,
      participationMode: data.participationMode,
      paymentPlan: data.paymentPlan,
      fixedAmountKobo: toKobo(data.fixedAmount),
      minAmountKobo: toKobo(data.minAmount),
      maxAmountKobo: toKobo(data.maxAmount),
      targetAmountKobo: toKobo(data.targetAmount),
      startsAt: openingFor(data.startsAt),
      deadlineAt: closingFor(data.deadlineAt),
      visibility: data.visibility,
      allowNonMembers: data.allowNonMembers,
      allowAnonymous: data.allowAnonymous,
      thankYouMessage: data.thankYouMessage,
    });
  } catch (error) {
    return classifySaveFailure(error, "Could not save the collection");
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function setCollectionTiersAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionTiersSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the options and try again" };

  const caller = await requireCallerContext();
  try {
    await setCollectionTiers(caller, {
      collectionId: parsed.data.collectionId,
      tiers: parsed.data.tiers.map((tier, index) => ({
        id: tier.id,
        name: tier.name,
        description: tier.description,
        priceKobo: fromNaira(tier.price),
        quantityLimit: tier.quantityLimit,
        perOrderLimit: tier.perOrderLimit,
        codePrefix: tier.codePrefix?.toUpperCase(),
        hidden: tier.hidden,
        sortOrder: tier.sortOrder ?? index,
      })),
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the options") };
  }
  revalidateCollection(slug, collectionSlug);
  // The ids the rows now hold, in display order. The wizard saves a step
  // every time it is completed (M7.5 part A), and a payload with no id makes
  // a NEW row — so without reading these back, editing an option twice would
  // give it two different identities. ADR 0010: identity is the id.
  return { ok: true, savedIds: await readRowIds("collection_tiers", parsed.data.collectionId) };
}

/** Ids of a collection's tiers or items, in the order a contributor sees them. RLS scopes the read to communities the caller holds a role in. */
async function readRowIds(table: "collection_tiers" | "collection_items", collectionId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from(table)
    .select("id")
    .eq("collection_id", collectionId)
    .order("sort_order")
    .order("name");
  return (data ?? []).map((row) => row.id as string);
}

export async function setTierHiddenAction(
  slug: string,
  collectionSlug: string,
  tierId: string,
  hidden: boolean,
): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await setTierHidden(caller, tierId, hidden);
  } catch (error) {
    return { error: messageFrom(error, "Could not change the option") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

// ── Type-specific configuration (§26–§32) ───────────────────────────────────
//
// One action per collection type rather than one that takes a blob. Each maps
// to the write function that knows that type's rules, so an item collection
// cannot be given a recurrence and a fixed collection cannot be given items.

export async function setCollectionItemsAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionItemsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the items and try again" };

  const caller = await requireCallerContext();
  try {
    await setCollectionItems(caller, {
      collectionId: parsed.data.collectionId,
      items: parsed.data.items.map((item, index) => ({
        id: item.id,
        name: item.name,
        description: item.description,
        priceKobo: fromNaira(item.price),
        quantityAvailable: item.quantityAvailable,
        maxPerOrder: item.maxPerOrder,
        // Was dropped here, which is why an uploaded item image never
        // survived the save that followed it: the editor produced the URL,
        // the schema carried it, the write function accepted it, and this
        // mapping quietly left it out.
        imageUrl: item.imageUrl,
        hidden: item.hidden,
        sortOrder: item.sortOrder ?? index,
      })),
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the items") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true, savedIds: await readRowIds("collection_items", parsed.data.collectionId) };
}

export async function setItemHiddenAction(
  slug: string,
  collectionSlug: string,
  itemId: string,
  hidden: boolean,
): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await setItemHidden(caller, itemId, hidden);
  } catch (error) {
    return { error: messageFrom(error, "Could not change the item") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function setCollectionEventAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionEventSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the event details and try again" };

  const caller = await requireCallerContext();
  try {
    await setCollectionEvent(caller, {
      collectionId: parsed.data.collectionId,
      eventStartsAt: parsed.data.eventStartsAt,
      eventEndsAt: parsed.data.eventEndsAt,
      venue: parsed.data.venue,
      collectAttendeeDetails: parsed.data.collectAttendeeDetails,
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the event details") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function setCollectionSuggestedAmountsAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionSuggestedAmountsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the suggested amounts" };

  const caller = await requireCallerContext();
  try {
    await setCollectionSuggestedAmounts(caller, {
      collectionId: parsed.data.collectionId,
      amountsKobo: parsed.data.amounts.map((amount) => fromNaira(amount)),
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the suggested amounts") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

// ── A fundraiser's story (§5/§19) ────────────────────────────────────────────

export async function setCollectionStoryAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionStorySchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the story and try again" };

  const caller = await requireCallerContext();
  try {
    await setCollectionStory(caller, parsed.data);
  } catch (error) {
    return { error: messageFrom(error, "Could not save the story") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function setCollectionRecurrenceAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionRecurrenceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the schedule and try again" };

  const caller = await requireCallerContext();
  try {
    await setCollectionRecurrence(caller, {
      collectionId: parsed.data.collectionId,
      frequency: parsed.data.frequency,
      intervalCount: parsed.data.intervalCount,
      startsOn: parsed.data.startsOn,
      dueAfterDays: parsed.data.dueAfterDays,
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the schedule") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

/**
 * A recurring plan's terms: when payment is due, the grace before a period
 * counts as overdue, and when the plan ends. Applies to periods not opened yet
 * only — a period already open keeps the due date and grace it opened with.
 * The database enforces that and the permission (collection.draft /
 * collection.publish). The AMOUNT of a published plan is not changed here: it
 * needs a second approver (requestAmountChangeAction, 20261203100000).
 */
export async function updateRecurringPlanAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = recurringPlanTermsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the plan and try again" };

  const caller = await requireCallerContext();
  try {
    await updateRecurringPlan(caller, {
      collectionId: parsed.data.collectionId,
      amountKobo: null,
      dueAfterDays: parsed.data.dueAfterDays,
      graceDays: parsed.data.graceDays,
      endsOn: parsed.data.endsOn,
      periodCount: parsed.data.periodCount,
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the plan") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

// ── A published plan's amount: second approver (20261203100000, PRD 17.5) ──

export interface AmountChangeView {
  requestId: string;
  status: "pending" | "approved" | "rejected" | "cancelled";
  currentAmountKobo: string;
  proposedAmountKobo: string;
  reason: string | null;
  requestedByName: string | null;
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  appliesFromCycleKey: string | null;
  requestedByMe: boolean;
  canDecide: boolean;
}

export async function loadAmountChangesAction(
  collectionId: string,
): Promise<{ error?: string; requests?: AmountChangeView[] }> {
  try {
    const rows = await listAmountChangeRequests(await requireCallerContext(), collectionId);
    return {
      requests: rows.map((r) => ({
        ...r,
        currentAmountKobo: r.currentAmountKobo.toString(),
        proposedAmountKobo: r.proposedAmountKobo.toString(),
      })),
    };
  } catch (error) {
    return { error: messageFrom(error, "Amount changes could not be loaded") };
  }
}

/**
 * Ask for a published plan's amount to change. Nothing changes until a
 * different officer holding collection.change_amount approves; then the new
 * amount applies from the next period that opens. Naira text in, kobo out.
 */
export async function requestAmountChangeAction(
  slug: string,
  collectionSlug: string,
  input: { collectionId: string; amount: string; reason?: string },
): Promise<ActionResult> {
  let amountKobo: bigint;
  try {
    amountKobo = fromNaira(input.amount);
  } catch {
    return { error: "Enter the amount in naira, like 5000" };
  }
  if (amountKobo <= 0n) return { error: "The amount must be more than ₦0" };
  const reason = input.reason?.trim().slice(0, 500) || null;
  try {
    await requestAmountChange(await requireCallerContext(), { collectionId: input.collectionId, amountKobo, reason });
  } catch (error) {
    return { error: messageFrom(error, "Could not request the change") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function decideAmountChangeAction(
  slug: string,
  collectionSlug: string,
  input: { requestId: string; approve: boolean; note?: string },
): Promise<ActionResult & { outcome?: "approved" | "rejected" }> {
  try {
    const outcome = await decideAmountChange(await requireCallerContext(), {
      requestId: input.requestId,
      approve: input.approve === true,
      note: input.note?.trim().slice(0, 500) || null,
    });
    revalidateCollection(slug, collectionSlug);
    return { ok: true, outcome };
  } catch (error) {
    return { error: messageFrom(error, "Could not record the decision") };
  }
}

export async function cancelAmountChangeAction(
  slug: string,
  collectionSlug: string,
  requestId: string,
): Promise<ActionResult> {
  try {
    await cancelAmountChange(await requireCallerContext(), requestId);
  } catch (error) {
    return { error: messageFrom(error, "Could not withdraw the request") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

/**
 * Opens the next period of a recurring collection now, ahead of its schedule
 * (the worker opens each period on its Lagos start date on its own).
 *
 * Opening a period also asks the audience for it: for a fixed-amount plan the
 * database creates each member's obligation for that period in the same
 * transaction (20261202100000). A member who joined later is not asked for
 * periods that opened before they joined.
 */
export async function openCollectionCycleAction(
  slug: string,
  collectionSlug: string,
  collectionId: string,
): Promise<ActionResult & { cycleKey?: string }> {
  const caller = await requireCallerContext();
  try {
    const cycle = await openCollectionCycle(caller, collectionId);
    revalidateCollection(slug, collectionSlug);
    return { ok: true, cycleKey: cycle.cycle_key };
  } catch (error) {
    return { error: messageFrom(error, "Could not open the next period") };
  }
}

export async function setCollectionFieldsAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionFieldsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the questions and try again" };

  // Session 87: a fundraiser asks no extra questions. Removing ones saved
  // before the rule (an empty list) is still allowed. The database refuses
  // the same thing (20261206100000); this answers first, in plain words.
  if (parsed.data.fields.length > 0 && (await categoryOf(parsed.data.collectionId)) === "fundraiser") {
    return { error: "A fundraiser does not ask extra questions.", code: "VALIDATION" };
  }

  const caller = await requireCallerContext();
  try {
    await setCollectionFields(caller, {
      collectionId: parsed.data.collectionId,
      fields: parsed.data.fields.map((field, index) => ({
        key: field.key,
        label: field.label,
        type: field.type,
        options: field.options,
        required: field.required,
        sortOrder: field.sortOrder ?? index,
      })),
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not save the questions") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

/**
 * After a publish was refused as NOT_PUBLISHABLE, the whole list of what is
 * missing — so the page can name every section and send the host to the
 * first one, rather than show only the one message the database raised.
 * Any other refusal (a status conflict, a permission) returns nothing here.
 */
async function problemsAfterRefusal(
  caller: Awaited<ReturnType<typeof requireCallerContext>>,
  collectionId: string,
  error: unknown,
): Promise<{ problems?: CollectionPublishProblem[] }> {
  if (!(error instanceof DatabaseError) || error.code !== "NOT_PUBLISHABLE") return {};
  try {
    return { problems: await getCollectionPublishProblems(caller, collectionId) };
  } catch {
    return {};
  }
}

/** What a draft still needs before it can be published, for the draft page. Empty = ready. */
export async function collectionPublishProblemsAction(
  collectionId: string,
): Promise<{ problems?: CollectionPublishProblem[]; error?: string }> {
  const caller = await requireCallerContext();
  try {
    return { problems: await getCollectionPublishProblems(caller, collectionId) };
  } catch (error) {
    return { error: messageFrom(error, "Could not check whether this collection is ready") };
  }
}

/** STM-01: `expected` is what the screen last saw. The database refuses the call if the collection has moved on since. */
export async function transitionCollectionStatusAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult & { status?: string; problems?: CollectionPublishProblem[] }> {
  const parsed = transitionCollectionStatusSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That change is not available" };

  const caller = await requireCallerContext();
  try {
    const status = await transitionCollectionStatus(caller, parsed.data);
    revalidateCollection(slug, collectionSlug);
    return { ok: true, status };
  } catch (error) {
    return {
      error: messageFrom(error, "Could not change the collection's status"),
      ...(await problemsAfterRefusal(caller, parsed.data.collectionId, error)),
    };
  }
}

/**
 * M13.3: host-facing publish with an explicit notify choice. Uses
 * `app.publish_collection` so the audit action name reflects what the host
 * chose (`collection.publish` enqueues, `collection.publish_silent` does
 * not). Everything else — state transition, published_at, published_by —
 * matches the ordinary publish path.
 */
export async function publishCollectionAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult & { status?: string; problems?: CollectionPublishProblem[] }> {
  const parsed = publishCollectionSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That publish choice is not available" };

  const caller = await requireCallerContext();
  try {
    const status = await publishCollection(caller, parsed.data);
    // A recurring plan whose start date has passed opens its due periods now rather than
    // at the worker's next pass (20261203100200). Best effort: the publish stands either
    // way, and the job opens them shortly if this did not. 0 for anything not recurring.
    if (status === "active") {
      try {
        await openDueCollectionPeriods(caller, parsed.data.collectionId);
      } catch {
        // The worker catches up.
      }
    }
    revalidateCollection(slug, collectionSlug);
    return { ok: true, status };
  } catch (error) {
    return {
      error: messageFrom(error, "Could not publish the collection"),
      ...(await problemsAfterRefusal(caller, parsed.data.collectionId, error)),
    };
  }
}

/**
 * Recipient preview for the publish, reminder and update-announcement
 * dialogs. `eligible` is the in-app audience (members with a linked
 * account). `email` is the member-record email reach — null until the
 * MEMBER-ANNOUNCEMENTS proposal is applied, in which case the dialog says
 * email reach is not available yet. Payment-status counts are deliberately
 * not returned: payment status cannot be established, so "unpaid" is not
 * offered. Read-only, scoped by each function's own permission check.
 */
export async function previewPublishRecipientsAction(
  collectionId: string,
  category: AnnouncementCategory = "announcement",
): Promise<
  | {
      eligible: number;
      with_obligation: number;
      awaiting: number;
      email: AnnouncementRecipientPreview | null;
    }
  | { error: string }
> {
  if (!["announcement", "update", "reminder"].includes(category)) return { error: "Unknown announcement type" };
  const caller = await requireCallerContext();
  try {
    const [publish, audience, email] = await Promise.all([
      countCollectionPublishRecipients(caller, collectionId),
      countCollectionAudience(caller, collectionId),
      previewCollectionAnnouncementRecipients(caller, collectionId, category),
    ]);
    return {
      eligible: publish.eligible,
      with_obligation: audience.with_obligation,
      awaiting: audience.awaiting,
      email,
    };
  } catch (error) {
    return { error: messageFrom(error, "Could not count the recipients") };
  }
}

/**
 * Member announcements: explicitly announce changes to a live collection.
 * The organiser picks what changed from a fixed list; an edit never sends
 * this by itself. Idempotent on the dialog's key.
 */
export async function announceCollectionUpdateAction(
  input: unknown,
): Promise<(ActionResult & { created?: boolean }) | { error: string }> {
  const parsed = announceCollectionUpdateSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That announcement is not valid" };

  const caller = await requireCallerContext();
  try {
    const result = await announceCollectionUpdate(caller, {
      collectionId: parsed.data.collectionId,
      changedFields: [...parsed.data.changedFields],
      idempotencyKey: parsed.data.idempotencyKey,
      customMessage: parsed.data.customMessage,
      targetAudience: parsed.data.targetAudience,
      targetGroupIds: parsed.data.targetGroupIds,
    });
    return { ok: true, created: result.created };
  } catch (error) {
    if (error instanceof AnnouncementsUnavailableError) return { error: error.message };
    return { error: messageFrom(error, "Could not send the announcement") };
  }
}

/**
 * M13.3 post-publish reminder (20261029100000). Sends a reminder on an
 * already-published collection. The DB function enforces permission
 * (collection.publish), state (active | scheduled) and idempotency on the
 * client-generated key; the audit insert fires the shared notification
 * trigger, which enqueues a pgmq message for the worker to fan out.
 *
 * No slug argument: the dialog opens with the current page already loaded,
 * so revalidation is unnecessary (the notification data a viewer sees comes
 * from the bell, not from this page).
 */
export async function sendCollectionReminderAction(
  input: unknown,
): Promise<
  (ActionResult & { auditLogId?: string; created?: boolean; notifyTarget?: "all" }) | { error: string }
> {
  const parsed = sendCollectionPublishReminderSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "That reminder is not valid" };

  const caller = await requireCallerContext();
  try {
    const result = await sendCollectionPublishReminder(caller, parsed.data);
    return {
      ok: true,
      auditLogId: result.auditLogId,
      created: result.created,
      notifyTarget: "all",
    };
  } catch (error) {
    return { error: messageFrom(error, "Could not send the reminder") };
  }
}

export async function deleteDraftCollectionAction(slug: string, collectionId: string): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await deleteDraftCollection(caller, collectionId);
  } catch (error) {
    return { error: messageFrom(error, "Could not discard the draft") };
  }
  revalidateCollection(slug);
  return { ok: true };
}

// ── Flyer (§33) ─────────────────────────────────────────────────────────────
//
// The bucket grants no client role any write, so these two actions are the only
// way an image gets in or out. Authorisation happens here, against the same
// permission every other collection edit checks — the storage layer deliberately
// knows nothing about who may touch which collection.

async function assertMayEditCollection(
  collectionId: string,
): Promise<{ communityId: string } | { error: string; code: SaveFailureCode }> {
  const supabase = await createClient();

  // RLS already limits this read to collections in communities the caller holds
  // a role in, so a collection id from elsewhere resolves to nothing.
  const { data } = await supabase
    .from("collections")
    .select("community_id, status")
    .eq("id", collectionId)
    .maybeSingle();

  if (!data) return { error: "That collection could not be found", code: "NOT_FOUND" };

  const access = await getCommunityAccess(data.community_id as string);
  if (!hasPermission(access, "collection.draft")) {
    return { error: "You do not have permission to change this collection", code: "FORBIDDEN" };
  }
  if (["closed", "archived", "suspended"].includes(data.status as string)) {
    return { error: `A ${data.status} collection cannot be edited`, code: "VALIDATION" };
  }

  return { communityId: data.community_id as string };
}

/**
 * Step 1 of a direct upload (lib/collection-image-upload.ts): checks the caller
 * may edit this collection, then returns a one-time signed URL for an object
 * path the SERVER chose inside this collection's folder. No image bytes pass
 * through here — only the declared type and size — so no server-action body
 * limit applies to a photograph, however large the bucket allows.
 */
export async function prepareCollectionImageUploadAction(
  collectionId: string,
  input: { kind: CollectionImageKind; contentType: string; size: number },
): Promise<ActionResult & { signedUrl?: string; publicUrl?: string }> {
  if (input?.kind !== "cover" && input?.kind !== "gallery") return { error: "Choose an image to upload", code: "VALIDATION" };
  if (typeof input.contentType !== "string" || typeof input.size !== "number") {
    return { error: "Choose an image to upload", code: "VALIDATION" };
  }

  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error, code: permitted.code };

  const prepared = await prepareCollectionImageUpload(permitted.communityId, collectionId, input.kind, {
    contentType: input.contentType,
    size: input.size,
  });
  if (prepared.error || !prepared.upload) {
    return { error: prepared.error ?? "The upload could not be started. Try again.", code: "UPLOAD" };
  }
  return { ok: true, signedUrl: prepared.upload.signedUrl, publicUrl: prepared.upload.publicUrl };
}

/**
 * Step 2 for a flyer/cover: attach an image the browser has uploaded. The URL
 * is checked against this collection's folder and against storage itself, so
 * a row never points at an upload that did not finish.
 */
export async function attachCoverAction(
  slug: string,
  collectionSlug: string,
  collectionId: string,
  url: string,
): Promise<ActionResult & { url?: string }> {
  if (typeof url !== "string") return { error: "Choose an image to upload", code: "VALIDATION" };
  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error, code: permitted.code };

  const confirmed = await confirmCollectionImage(permitted.communityId, collectionId, "cover", url);
  if (confirmed.error) return { error: confirmed.error, code: "UPLOAD" };

  const caller = await requireCallerContext();
  try {
    await setCollectionCover(caller, { collectionId, coverImageUrl: url });
  } catch (error) {
    // The object is already in the bucket and now belongs to nothing, so it is
    // taken back out. Leaving it would be storage nobody can see or delete.
    await removeCollectionCover(permitted.communityId, collectionId, url);
    return classifySaveFailure(error, "The image was uploaded but could not be attached");
  }

  revalidateCollection(slug, collectionSlug);
  return { ok: true, url };
}

export async function removeCoverAction(
  slug: string,
  collectionSlug: string,
  collectionId: string,
  url: string,
): Promise<ActionResult> {
  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error };

  const caller = await requireCallerContext();
  try {
    await setCollectionCover(caller, { collectionId, coverImageUrl: undefined });
  } catch (error) {
    return { error: messageFrom(error, "Could not remove the image") };
  }

  // The row is cleared first: an object left in the bucket is wasted storage,
  // while a row pointing at a deleted object is a broken page.
  const removed = await removeCollectionCover(permitted.communityId, collectionId, url);
  if (removed.error) return { error: removed.error };

  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

// ── Item images (§4/§16/§21) ─────────────────────────────────────────────────
//
// Same shape as the flyer actions just above: the browser holds no storage
// credential, `assertMayEditCollection` is the one gate, and a failed attach
// takes the object back out rather than leaving orphaned storage.

export async function uploadItemImageAction(
  slug: string,
  collectionSlug: string,
  collectionId: string,
  formData: FormData,
): Promise<ActionResult & { url?: string }> {
  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error };

  const file = formData.get("image");
  if (!(file instanceof File)) return { error: "Choose an image to upload" };

  const uploaded = await uploadItemImage(permitted.communityId, collectionId, file);
  if (uploaded.error || !uploaded.url) return { error: uploaded.error ?? "The image could not be uploaded" };

  // Unlike the flyer, an item image is not attached by its own write function
  // — it travels with the rest of that item's fields the next time the item
  // list is saved (setCollectionItemsAction). This call only produces the URL.
  return { ok: true, url: uploaded.url };
}

export async function removeItemImageAction(collectionId: string, url: string): Promise<ActionResult> {
  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error };

  const removed = await removeItemImage(permitted.communityId, collectionId, url);
  if (removed.error) return { error: removed.error };
  return { ok: true };
}

// ── A fundraiser's gallery (20261201100000) ───────────────────────────────
//
// Same shape as the flyer: the browser holds no storage credential,
// `assertMayEditCollection` is the gate, and `app.set_collection_gallery`
// accepts only objects in this collection's own folder. Which objects to
// delete afterwards is decided from what the DATABASE held before the save,
// never from a list the browser sends.
//
// Session 87: images are uploaded straight to storage
// (`prepareCollectionImageUploadAction`, kind "gallery"); this file no longer
// receives their bytes.

const GALLERY_MAX = 10;

/** The gallery as stored: its rows, or — before any gallery was saved — the cover alone. */
async function storedGallery(collectionId: string): Promise<string[]> {
  const supabase = await createClient();
  const [{ data: rows }, { data: collection }] = await Promise.all([
    supabase.from("collection_images").select("url").eq("collection_id", collectionId).order("sort_order"),
    supabase.from("collections").select("cover_image_url").eq("id", collectionId).maybeSingle(),
  ]);
  const urls = (rows ?? []).map((row: { url: string }) => row.url);
  if (urls.length > 0) return urls;
  const cover = (collection as { cover_image_url: string | null } | null)?.cover_image_url;
  return cover ? [cover] : [];
}

export async function setCollectionGalleryAction(
  slug: string,
  collectionSlug: string,
  collectionId: string,
  urls: string[],
): Promise<ActionResult & { urls?: string[] }> {
  if (!Array.isArray(urls) || urls.some((url) => typeof url !== "string")) {
    return { error: "Those images could not be read", code: "VALIDATION" };
  }
  if (urls.length > GALLERY_MAX) return { error: `A campaign can show at most ${GALLERY_MAX} images`, code: "VALIDATION" };

  const permitted = await assertMayEditCollection(collectionId);
  if ("error" in permitted) return { error: permitted.error, code: permitted.code };

  const before = await storedGallery(collectionId);

  // Every image that is NEW to this gallery must be an upload that really
  // finished, into this collection's own gallery folder. Checked before the
  // write, so a failed or half-finished upload never becomes a row — and the
  // stored gallery is left exactly as it was.
  for (const url of urls.filter((url) => !before.includes(url))) {
    const confirmed = await confirmCollectionImage(permitted.communityId, collectionId, "gallery", url);
    if (confirmed.error) return { error: confirmed.error, code: "UPLOAD" };
  }

  const caller = await requireCallerContext();
  try {
    await setCollectionGallery(caller, { collectionId, urls });
  } catch (error) {
    return classifySaveFailure(error, "Could not save the images");
  }

  // Objects that were in the gallery and no longer are — removed only AFTER
  // the new list is stored, so a replacement never leaves the page without
  // its old image first. A failure here leaves an unreferenced object in
  // storage, never a broken page, so it is logged rather than reported.
  for (const url of before.filter((url) => !urls.includes(url))) {
    const removed = await removeCollectionCover(permitted.communityId, collectionId, url);
    if (removed.error) console.error(JSON.stringify({ msg: "gallery_object_not_removed", collectionId }));
  }
  // Uploads abandoned between the PUT and a save (closed tab, lost
  // connection), at least a day old and referenced by nothing.
  try {
    await sweepAbandonedGalleryUploads(permitted.communityId, collectionId, urls);
  } catch {
    console.error(JSON.stringify({ msg: "gallery_sweep_failed", collectionId }));
  }

  revalidateCollection(slug, collectionSlug);
  return { ok: true, urls };
}

/** Whether a fundraiser's page lists recent donations. Presentation only. */
export async function setCollectionActivityVisibilityAction(
  slug: string,
  collectionSlug: string,
  input: { collectionId: string; show: boolean },
): Promise<ActionResult> {
  if (typeof input?.collectionId !== "string" || typeof input.show !== "boolean") {
    return { error: "Say whether to show recent donations" };
  }
  const caller = await requireCallerContext();
  try {
    await setCollectionActivityVisibility(caller, input);
  } catch (error) {
    return { error: messageFrom(error, "Could not save whether to show recent donations") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

// ── Audience ────────────────────────────────────────────────────────────────

export async function setCollectionAudienceAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = setCollectionAudienceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Choose who this collection is for" };

  const caller = await requireCallerContext();
  try {
    await setCollectionAudience(caller, parsed.data);
  } catch (error) {
    return { error: messageFrom(error, "Could not save who this collection is for") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

/**
 * Materialises obligations for members who are eligible and have none.
 *
 * Deliberately an action someone takes, never a trigger: a member joining a
 * group must not acquire a debt on their own, and this is the button that
 * decides otherwise. It never removes an obligation.
 */
export async function syncObligationsAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult & { created?: number }> {
  const parsed = syncObligationsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Could not add these obligations" };

  const caller = await requireCallerContext();
  try {
    const created = await syncCollectionObligations(caller, {
      collectionId: parsed.data.collectionId,
      expectedAmountKobo: toKobo(parsed.data.expectedAmount),
      dueAt: parsed.data.dueAt,
      cycleKey: parsed.data.cycleKey,
    });
    revalidateCollection(slug, collectionSlug);
    return { ok: true, created };
  } catch (error) {
    return { error: messageFrom(error, "Could not add these obligations") };
  }
}

// ── Obligations ─────────────────────────────────────────────────────────────

export async function assignObligationsAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult & { created?: number }> {
  const parsed = assignObligationsSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Select who is expected to pay" };

  const caller = await requireCallerContext();
  try {
    const created = await assignObligations(caller, {
      collectionId: parsed.data.collectionId,
      memberIds: parsed.data.memberIds,
      expectedAmountKobo: toKobo(parsed.data.expectedAmount),
      dueAt: parsed.data.dueAt,
      cycleKey: parsed.data.cycleKey,
      tierId: parsed.data.tierId,
    });
    revalidateCollection(slug, collectionSlug);
    return { ok: true, created };
  } catch (error) {
    return { error: messageFrom(error, "Could not assign these members") };
  }
}

export async function updateObligationAmountAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = updateObligationAmountSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter an amount" };

  const caller = await requireCallerContext();
  try {
    await updateObligationAmount(caller, {
      obligationId: parsed.data.obligationId,
      expectedAmountKobo: fromNaira(parsed.data.expectedAmount),
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not change the amount") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function exemptObligationAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = exemptObligationSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Give a reason" };

  const caller = await requireCallerContext();
  try {
    await exemptObligation(caller, parsed.data);
  } catch (error) {
    return { error: messageFrom(error, "Could not exempt this member") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function waiveObligationAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = waiveObligationSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Enter an amount and a reason" };

  const caller = await requireCallerContext();
  try {
    await waiveObligationAmount(caller, {
      obligationId: parsed.data.obligationId,
      waivedAmountKobo: fromNaira(parsed.data.waivedAmount),
      reason: parsed.data.reason,
    });
  } catch (error) {
    return { error: messageFrom(error, "Could not waive this amount") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

export async function cancelObligationAction(
  slug: string,
  collectionSlug: string,
  input: unknown,
): Promise<ActionResult> {
  const parsed = cancelObligationSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Could not cancel this" };

  const caller = await requireCallerContext();
  try {
    await cancelObligation(caller, parsed.data);
  } catch (error) {
    return { error: messageFrom(error, "Could not cancel this obligation") };
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}

/**
 * Remembers how far through the wizard a draft got (M7.6 part A4).
 *
 * Deliberately quiet. Nothing an organiser does depends on it succeeding, and
 * an error banner about a remembered form position would be noise over
 * whatever they were actually doing. The database refuses it on a published
 * collection by returning, not by raising, for the same reason.
 *
 * It does NOT revalidate anything. A remembered form position changes nothing
 * on any screen, and throwing away the collection page's cache on every click
 * of Continue is work nobody asked for.
 */
export async function rememberStepAction(
  _slug: string,
  _collectionSlug: string,
  collectionId: string,
  step: number,
): Promise<void> {
  try {
    await setCollectionDraftStep(await requireCallerContext(), { collectionId, step });
  } catch {
    // See above.
  }
}

/**
 * Who bears the fees (M7.7 §5).
 *
 * Configuration, not a charge. Phase 4 is not implemented and nothing here
 * initiates, records or moves money — this saves the organiser's answer so
 * that when payment does exist, the split was decided before the first
 * contributor ever saw the page rather than after.
 */
export async function setCollectionFeeModeAction(
  slug: string,
  collectionSlug: string,
  input: { collectionId: string; feeMode: "community_absorbs" | "contributor_pays" },
): Promise<ActionResult> {
  if (input.feeMode !== "community_absorbs" && input.feeMode !== "contributor_pays") {
    return { error: "Say who bears the fees", code: "VALIDATION" };
  }
  // Session 87: on a fundraiser the donor always pays the fees. Refused here
  // for a clear answer; the database refuses it too (20261206100000).
  if (input.feeMode === "community_absorbs" && (await categoryOf(input.collectionId)) === "fundraiser") {
    return { error: "On a fundraiser the donor always pays the fees.", code: "VALIDATION" };
  }

  const caller = await requireCallerContext();
  try {
    await setCollectionFeeMode(caller, input);
  } catch (error) {
    return classifySaveFailure(error, "Could not save who pays the fees");
  }
  revalidateCollection(slug, collectionSlug);
  return { ok: true };
}
