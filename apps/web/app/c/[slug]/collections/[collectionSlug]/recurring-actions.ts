"use server";

import {
  DatabaseError,
  getCommunityNoticeStatus,
  getRecurringMemberHistory,
  listRecurringPeriodRoster,
  listRecurringPeriods,
  sendRecurringPaymentReminders,
  type PeriodPhase,
  type PeriodReminderBlock,
  type PeriodRosterFilter,
  type PeriodState,
} from "@kolekto/db";
import { revalidatePath } from "next/cache";
import { requireCallerContext } from "../../../../../lib/caller.ts";
import { createClient } from "../../../../../lib/supabase/server.ts";

/**
 * The Periods view of a recurring collection (20261202100000).
 *
 * SECURITY. The collection is resolved from the slugs through RLS, then every
 * read and write runs as the signed-in officer: the database checks
 * transaction.view (reads) and reminder.send (reminders) itself. Nothing here
 * decides a status or an amount — states and kobo come from SQL, derived from
 * payment records. Kobo crosses to the browser as decimal text.
 */

const ROSTER_PAGE_SIZE = 50;
const FILTERS: readonly PeriodRosterFilter[] = ["all", "paid", "unpaid", "overdue", "pending", "exempt", "missed_2"];

async function resolve(slug: string, collectionSlug: string) {
  const supabase = await createClient();
  const { data: community } = await supabase.from("communities").select("id").eq("slug", slug).maybeSingle();
  if (!community) return { error: "That community could not be found" as const };
  const { data: collection } = await supabase
    .from("collections")
    .select("id")
    .eq("community_id", community.id)
    .eq("slug", collectionSlug)
    .maybeSingle();
  if (!collection) return { error: "That collection could not be found" as const };
  return { collectionId: collection.id as string, communityId: community.id as string };
}

function messageFor(error: unknown, fallback: string): string {
  if (!(error instanceof DatabaseError)) return fallback;
  if (error.code === "FORBIDDEN") return "You do not have permission to do that on this collection.";
  return error.message || fallback;
}

export interface PeriodView {
  cycleKey: string;
  label: string;
  periodStart: string;
  periodEnd: string;
  dueOn: string;
  overdueAfter: string;
  opened: boolean;
  phase: PeriodPhase;
  expectedCount: number;
  paidCount: number;
  dueCount: number;
  overdueCount: number;
  pendingCount: number;
  exemptCount: number;
  expectedKobo: string;
  collectedKobo: string;
  outstandingKobo: string;
}

export async function loadPeriodsAction(
  slug: string,
  collectionSlug: string,
): Promise<{ error?: string; periods?: PeriodView[]; emailNoticeAttested?: boolean | null }> {
  const resolved = await resolve(slug, collectionSlug);
  if ("error" in resolved) return { error: resolved.error };
  try {
    const caller = await requireCallerContext();
    const periods = await listRecurringPeriods(caller, resolved.collectionId);
    // Reminder emails go out only once the community has confirmed its member notice
    // (the worker skips them otherwise). Null when this officer cannot read it: no warning.
    const notice = await getCommunityNoticeStatus(caller, resolved.communityId).catch(() => null);
    return {
      emailNoticeAttested: notice ? notice.attested : null,
      periods: periods.map((p) => ({
        ...p,
        expectedKobo: p.expectedKobo.toString(),
        collectedKobo: p.collectedKobo.toString(),
        outstandingKobo: p.outstandingKobo.toString(),
      })),
    };
  } catch (error) {
    return { error: messageFor(error, "The periods could not be loaded.") };
  }
}

export interface PeriodRosterRowView {
  memberId: string;
  fullName: string;
  memberCode: string | null;
  expectedKobo: string;
  paidKobo: string;
  state: PeriodState;
  paidAt: string | null;
  lastAttemptFailed: boolean;
  missedCount: number;
  outstandingCount: number;
  outstandingKobo: string;
  lastRemindedAt: string | null;
  canRemind: boolean;
  blockedReason: PeriodReminderBlock | null;
}

export async function loadPeriodRosterAction(
  slug: string,
  collectionSlug: string,
  input: { cycleKey: string; filter: PeriodRosterFilter; search?: string; offset: number },
): Promise<{ error?: string; rows?: PeriodRosterRowView[]; total?: number; pageSize?: number }> {
  const resolved = await resolve(slug, collectionSlug);
  if ("error" in resolved) return { error: resolved.error };
  if (!FILTERS.includes(input.filter)) return { error: "Choose a filter from the list." };
  try {
    const page = await listRecurringPeriodRoster(await requireCallerContext(), {
      collectionId: resolved.collectionId,
      cycleKey: input.cycleKey.slice(0, 20),
      filter: input.filter,
      search: input.search?.trim().slice(0, 100) || undefined,
      limit: ROSTER_PAGE_SIZE,
      offset: Math.max(0, Math.floor(input.offset)),
    });
    return {
      rows: page.rows.map((r) => ({
        memberId: r.memberId,
        fullName: r.fullName,
        memberCode: r.memberCode,
        expectedKobo: r.expectedKobo.toString(),
        paidKobo: r.paidKobo.toString(),
        state: r.state,
        paidAt: r.paidAt,
        lastAttemptFailed: r.lastAttemptFailed,
        missedCount: r.missedCount,
        outstandingCount: r.outstandingCount,
        outstandingKobo: r.outstandingKobo.toString(),
        lastRemindedAt: r.lastRemindedAt,
        canRemind: r.canRemind,
        blockedReason: r.blockedReason,
      })),
      total: page.total,
      pageSize: ROSTER_PAGE_SIZE,
    };
  } catch (error) {
    return { error: messageFor(error, "The contributors could not be loaded.") };
  }
}

export interface MemberHistoryRowView {
  cycleKey: string;
  label: string;
  dueOn: string;
  overdueAfter: string;
  included: boolean;
  expectedKobo: string;
  paidKobo: string;
  state: PeriodState | "not_included";
  paidAt: string | null;
  paymentReference: string | null;
}

export async function loadMemberHistoryAction(
  slug: string,
  collectionSlug: string,
  memberId: string,
): Promise<{ error?: string; rows?: MemberHistoryRowView[] }> {
  const resolved = await resolve(slug, collectionSlug);
  if ("error" in resolved) return { error: resolved.error };
  try {
    const rows = await getRecurringMemberHistory(await requireCallerContext(), {
      collectionId: resolved.collectionId,
      memberId,
    });
    return {
      rows: rows.map((r) => ({
        cycleKey: r.cycleKey,
        label: r.label,
        dueOn: r.dueOn,
        overdueAfter: r.overdueAfter,
        included: r.included,
        expectedKobo: r.expectedKobo.toString(),
        paidKobo: r.paidKobo.toString(),
        state: r.state,
        paidAt: r.paidAt,
        paymentReference: r.paymentReference,
      })),
    };
  } catch (error) {
    return { error: messageFor(error, "This member's history could not be loaded.") };
  }
}

/**
 * Remind members about what they owe. With a period, only members who still
 * owe that period are reminded; without one, members with anything due or
 * overdue. The database re-checks each member at send time (a member who paid
 * in the meantime is skipped and counted), and the email is written when it
 * is sent, from what the member owes at that moment.
 */
export async function sendPeriodRemindersAction(
  slug: string,
  collectionSlug: string,
  input: { memberIds: string[]; cycleKey: string | null; idempotencyKey: string },
): Promise<{
  error?: string;
  sent?: number;
  skipped?: { paid: number; cooldown: number; ineligible: number; unreachable: number };
}> {
  const resolved = await resolve(slug, collectionSlug);
  if ("error" in resolved) return { error: resolved.error };
  if (input.memberIds.length === 0) return { error: "Choose at least one member." };
  try {
    const r = await sendRecurringPaymentReminders(await requireCallerContext(), {
      collectionId: resolved.collectionId,
      memberIds: input.memberIds.slice(0, 500),
      cycleKey: input.cycleKey ? input.cycleKey.slice(0, 20) : null,
      idempotencyKey: input.idempotencyKey.slice(0, 120),
    });
    revalidatePath(`/c/${slug}/collections/${collectionSlug}`);
    return {
      sent: r.sentCount,
      skipped: {
        paid: r.skippedPaid,
        cooldown: r.skippedCooldown,
        ineligible: r.skippedIneligible,
        unreachable: r.skippedUnreachable,
      },
    };
  } catch (error) {
    return { error: messageFor(error, "The reminders could not be sent.") };
  }
}
