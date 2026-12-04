import { fromNaira } from "@kolekto/domain";
import { collectionNameSchema, nairaAmountSchema, type CollectionAudienceMode } from "@kolekto/validation";
import type { Flow, FlowStep, PricedRow, SectionKind } from "./flows.ts";
import { integerProblem, QUANTITY_RANGES } from "../numeric-input.ts";

/** A tier or item row with whichever whole-number limits it carries. */
type QuantityRow = PricedRow & {
  readonly description?: string | undefined;
  readonly quantityLimit?: string | undefined;
  readonly perOrderLimit?: string | undefined;
  readonly quantityAvailable?: string | undefined;
  readonly maxPerOrder?: string | undefined;
};

/** collectionDescriptionSchema's limit — the collection description, stored as Markdown. */
export const DESCRIPTION_MAX_LENGTH = 2000;
/** tierSchema's and itemSchema's limit on a row's own description. */
export const ROW_DESCRIPTION_MAX_LENGTH = 500;
/** storyPartSchema's limit on each part of a fundraiser's story. */
export const STORY_PART_MAX_LENGTH = 2000;

/** Blank or within `max` once trimmed — the same trim the server schema applies before counting. */
const fits = (value: string | undefined, max: number): boolean => (value ?? "").trim().length <= max;

/**
 * Whether a step may be left, decided before the server is asked.
 *
 * Every rule here restates one the server or the database already enforces
 * (`nairaAmountSchema`, `collectionNameSchema`, the min ≤ max CHECK, unique
 * names per collection). The server stays the authority; this exists so an
 * organiser learns about a problem beside the field, before pressing
 * Continue, instead of from one banner afterwards.
 *
 * Pure, so the same answer drives the Continue button, the field messages and
 * where a resumed draft opens.
 */

export interface WizardSnapshot {
  name: string;
  /** The collection description (Markdown). Absent means "not checked here". */
  description?: string | undefined;
  /** A fundraiser's story parts (Markdown). */
  story?: { what: string; why: string; impact: string } | undefined;
  eventStartsAt: string;
  eventEndsAt: string;
  fixedAmount: string;
  minAmount: string;
  maxAmount: string;
  targetAmount: string;
  suggestedAmounts: readonly string[];
  tiers: readonly QuantityRow[];
  items: readonly QuantityRow[];
  audienceMode: CollectionAudienceMode;
  audienceGroupIds: readonly string[];
  startsAt: string;
  deadlineAt: string;
  codes: { enabled: boolean; prefix: string };
  canConfigureCodes: boolean;
  codesLocked: boolean;
  /** The repeat schedule, on a recurring flow. Absent elsewhere. */
  recurrence?: { intervalCount: string; dueAfterDays: string } | undefined;
  /** The reference numbering, when references are being configured. */
  codeNumbers?: { digits: string; startNumber: string; style: "sequential" | "random" } | undefined;
}

const validAmount = (value: string): boolean => nairaAmountSchema.safeParse(value).success;
const validOptionalAmount = (value: string): boolean => value.trim() === "" || validAmount(value);

/** "Smallest" above "largest" — the message for the largest field, or undefined. */
export function rangeProblem(minAmount: string, maxAmount: string): string | undefined {
  if (!validAmount(minAmount) || !validAmount(maxAmount)) return undefined;
  return fromNaira(minAmount) > fromNaira(maxAmount) ? "Must be at least the smallest amount." : undefined;
}

/** A sales or order window that closes before it opens — the message for the closing field, or undefined. */
export function windowProblem(opens: string, closes: string): string | undefined {
  if (opens.trim() === "" || closes.trim() === "") return undefined;
  return Date.parse(closes) < Date.parse(opens) ? "Must be after it opens." : undefined;
}

/** An event that ends before it starts — the message for the end field, or undefined. */
export function eventEndProblem(startsAt: string, endsAt: string): string | undefined {
  return windowProblem(startsAt, endsAt) ? "Must be after it starts." : undefined;
}

/** Every whole-number limit on a row is blank or in range. */
export function rowQuantitiesReady(row: QuantityRow): boolean {
  return (
    !integerProblem(row.quantityLimit, QUANTITY_RANGES.tierQuantity) &&
    !integerProblem(row.perOrderLimit, QUANTITY_RANGES.tierPerOrder) &&
    !integerProblem(row.quantityAvailable, QUANTITY_RANGES.itemQuantity) &&
    !integerProblem(row.maxPerOrder, QUANTITY_RANGES.itemPerOrder) &&
    fits(row.description, ROW_DESCRIPTION_MAX_LENGTH)
  );
}

function rowsReady(rows: readonly QuantityRow[]): boolean {
  if (rows.length === 0) return false;
  const names = rows.map((row) => row.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) return false;
  return rows.every((row) => row.name.trim() !== "" && validAmount(row.price) && rowQuantitiesReady(row));
}

export function sectionReady(section: SectionKind, snapshot: WizardSnapshot, flow: Flow): boolean {
  switch (section) {
    case "basics":
      return collectionNameSchema.safeParse(snapshot.name).success && fits(snapshot.description, DESCRIPTION_MAX_LENGTH);
    case "story":
      return (
        collectionNameSchema.safeParse(snapshot.name).success &&
        fits(snapshot.description, DESCRIPTION_MAX_LENGTH) &&
        (!snapshot.story ||
          (fits(snapshot.story.what, STORY_PART_MAX_LENGTH) &&
            fits(snapshot.story.why, STORY_PART_MAX_LENGTH) &&
            fits(snapshot.story.impact, STORY_PART_MAX_LENGTH)))
      );
    case "event":
      return (
        collectionNameSchema.safeParse(snapshot.name).success &&
        fits(snapshot.description, DESCRIPTION_MAX_LENGTH) &&
        snapshot.eventStartsAt.trim() !== "" &&
        !eventEndProblem(snapshot.eventStartsAt, snapshot.eventEndsAt)
      );
    case "amount":
      return validAmount(snapshot.fixedAmount);
    case "openAmount":
      return (
        validOptionalAmount(snapshot.minAmount) &&
        validOptionalAmount(snapshot.maxAmount) &&
        validOptionalAmount(snapshot.targetAmount) &&
        snapshot.suggestedAmounts.every(validOptionalAmount) &&
        !rangeProblem(snapshot.minAmount, snapshot.maxAmount)
      );
    case "goal":
      return (
        validOptionalAmount(snapshot.minAmount) &&
        validOptionalAmount(snapshot.targetAmount) &&
        snapshot.suggestedAmounts.every(validOptionalAmount)
      );
    case "packages":
    case "tickets":
      return rowsReady(snapshot.tiers);
    case "items":
      return rowsReady(snapshot.items);
    case "schedule":
      return (
        !snapshot.recurrence ||
        (!integerProblem(snapshot.recurrence.intervalCount, QUANTITY_RANGES.recurrenceInterval, { required: true }) &&
          !integerProblem(snapshot.recurrence.dueAfterDays, QUANTITY_RANGES.recurrenceDueDays))
      );
    case "audience":
      return snapshot.audienceMode !== "groups" || snapshot.audienceGroupIds.length > 0;
    case "timing":
      return (
        (flow.timing !== "sales_window" && flow.timing !== "order_window") ||
        !windowProblem(snapshot.startsAt, snapshot.deadlineAt)
      );
    case "reference":
      return (
        !snapshot.canConfigureCodes ||
        snapshot.codesLocked ||
        !snapshot.codes.enabled ||
        (snapshot.codes.prefix.trim().length >= 2 &&
          (!snapshot.codeNumbers ||
            snapshot.codeNumbers.style === "random" ||
            (!integerProblem(snapshot.codeNumbers.digits, QUANTITY_RANGES.referenceDigits, { required: true }) &&
              !integerProblem(snapshot.codeNumbers.startNumber, QUANTITY_RANGES.referenceStart, { required: true }))))
      );
    default:
      return true;
  }
}

export function stepReady(step: FlowStep, snapshot: WizardSnapshot, flow: Flow): boolean {
  return step.sections.every((section) => sectionReady(section, snapshot, flow));
}

/**
 * The wizard sections a publish problem points at.
 *
 * `app.collection_publish_problems` names a section in the database's terms
 * (one name per thing a collection can lack); the wizard has a name per way
 * of ASKING for it — a ticketed event asks for "tickets", a package
 * collection for "packages", both of which are tiers. Unknown values map to
 * nothing, so a newer database cannot send the wizard somewhere wrong.
 */
const PROBLEM_SECTIONS: Record<string, readonly SectionKind[]> = {
  basics: ["basics", "story", "event"],
  event: ["event"],
  amount: ["amount"],
  tiers: ["packages", "tickets"],
  items: ["items"],
  schedule: ["schedule"],
  audience: ["audience"],
  timing: ["timing"],
};

/**
 * The step (1 = the flow's first) that asks for a publish problem's section,
 * or null when this flow has no such step. Used when "Continue editing"
 * sends the host straight to what is missing.
 */
export function stepForProblemSection(flow: Flow, section: string): number | null {
  const wanted = PROBLEM_SECTIONS[section];
  if (!wanted) return null;
  const index = flow.steps.findIndex((step) => step.sections.some((kind) => wanted.includes(kind)));
  return index === -1 ? null : index + 1;
}

/** The first of `sections` this step shows, for scrolling to it. */
export function problemSectionIn(step: FlowStep, section: string): SectionKind | null {
  const wanted = PROBLEM_SECTIONS[section] ?? [];
  return step.sections.find((kind) => wanted.includes(kind)) ?? null;
}

/**
 * Where a resumed draft opens: the step it was left on, unless an earlier
 * step still has something required missing.
 *
 * `stored` is `collections.draft_step`, which counts the type picker as 0 and
 * the flow's first step as 1. Drafts saved before the 2026-11 redesign stored
 * positions in longer flows, so the value is clamped first; and because every
 * value is read back from rows, opening on an earlier step than before loses
 * nothing — while opening past an unfinished required step would.
 */
export function resumeStep(flow: Flow, stored: number, snapshot: WizardSnapshot): number {
  const clamped = Math.min(Math.max(stored, 1), flow.steps.length);
  const firstIncomplete = flow.steps.findIndex((step) => !stepReady(step, snapshot, flow));
  return firstIncomplete === -1 ? clamped : Math.min(clamped, firstIncomplete + 1);
}
