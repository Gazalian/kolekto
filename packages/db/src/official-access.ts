/**
 * Permission-based officials and community email switches
 * (20261208100100, 20261208100200).
 *
 * Every rule — who may give what, never one's own access, never an owner's,
 * a delegated administrator only within their scope, acceptance re-checking
 * the inviter — is the database's. These are thin, typed callers.
 */

import type { TransactionSql } from "postgres";
import { type CallerContext, runWrite, withCallerContext } from "./client.ts";
import type { OfficerRole } from "./types.ts";

function call<T>(caller: CallerContext, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return runWrite(() => withCallerContext(caller, fn));
}

const iso = (value: Date | string | null): string | null =>
  value === null ? null : value instanceof Date ? value.toISOString() : value;

// ── The team list ────────────────────────────────────────────────────────────

export interface CommunityOfficial {
  officerTermId: string;
  userId: string;
  fullName: string;
  /** Account email; null unless the caller may invite/manage officials, or it is the caller. */
  email: string | null;
  title: string | null;
  role: OfficerRole;
  isOwner: boolean;
  /** Holds a predefined role (admin, treasurer, collector, viewer) not yet moved onto explicit permissions. */
  legacyRole: boolean;
  /** Effective permissions (role ∪ grants); null when the caller may not see them. */
  permissions: string[] | null;
  /** What this person may hand on (only with officer.delegate); null when hidden. */
  delegationScope: string[] | null;
  isSecondApprover: boolean;
  secondApproverEligible: boolean;
  isSelf: boolean;
  startedAt: string;
  /** The caller may edit or remove this person's access (the database decides again on save). */
  canManage: boolean;
}

export async function listCommunityOfficials(caller: CallerContext, communityId: string): Promise<CommunityOfficial[]> {
  const rows = await call(caller, (tx) =>
    tx<
      {
        officer_term_id: string;
        user_id: string;
        full_name: string;
        email: string | null;
        title: string | null;
        role: OfficerRole;
        is_owner: boolean;
        legacy_role: boolean;
        permissions: string[] | null;
        delegation_scope: string[] | null;
        is_second_approver: boolean;
        second_approver_eligible: boolean;
        is_self: boolean;
        started_at: Date;
        can_manage: boolean;
      }[]
    >`select * from app.community_officials(${communityId})`,
  );
  return rows.map((r) => ({
    officerTermId: r.officer_term_id,
    userId: r.user_id,
    fullName: r.full_name,
    email: r.email,
    title: r.title,
    role: r.role,
    isOwner: r.is_owner,
    legacyRole: r.legacy_role,
    permissions: r.permissions,
    delegationScope: r.delegation_scope,
    isSecondApprover: r.is_second_approver,
    secondApproverEligible: r.second_approver_eligible,
    isSelf: r.is_self,
    startedAt: iso(r.started_at)!,
    canManage: r.can_manage,
  }));
}

/** What the caller may give to, or remove from, another official right now (UI mirror only). */
export async function myAssignablePermissions(caller: CallerContext, communityId: string): Promise<string[]> {
  const rows = await call(caller, (tx) =>
    tx<{ permission: string }[]>`select permission from app.my_assignable_permissions(${communityId})`,
  );
  return rows.map((r) => r.permission);
}

/**
 * Sets an official's title and exact permission set; an owner may also set
 * their delegation scope (pass undefined to keep it). Returns the official's
 * current term id — new when a legacy role was moved onto explicit permissions.
 */
export async function setOfficialAccess(
  caller: CallerContext,
  input: { officerTermId: string; title: string; permissions: readonly string[]; delegationScope?: readonly string[] | undefined },
): Promise<string> {
  const [row] = await call(caller, (tx) =>
    tx<{ id: string }[]>`select app.set_official_access(
      ${input.officerTermId}, ${input.title}, ${[...input.permissions]}::text[],
      ${input.delegationScope === undefined ? null : [...input.delegationScope]}::text[]
    ) as id`,
  );
  return row!.id;
}

export async function createOfficialInvitation(
  caller: CallerContext,
  input: {
    communityId: string;
    title: string;
    permissions: readonly string[];
    delegationScope?: readonly string[] | undefined;
    inviteeName: string;
    inviteeEmail?: string | undefined;
    inviteePhoneE164?: string | undefined;
  },
): Promise<{ id: string; token: string }> {
  const [row] = await call(caller, (tx) =>
    tx<{ id: string; token: string }[]>`select * from app.create_official_invitation(
      ${input.communityId}, ${input.title}, ${[...input.permissions]}::text[],
      ${input.delegationScope && input.delegationScope.length > 0 ? [...input.delegationScope] : null}::text[],
      ${input.inviteeName}, ${input.inviteePhoneE164 ?? null}, ${input.inviteeEmail ?? null}
    )`,
  );
  return row!;
}

// ── Community email switches (20261208100200) ────────────────────────────────

export type CommunityEmailTopic = "announcements" | "updates" | "reminders";

export interface CommunityNotificationSettings {
  announcementsEmail: boolean;
  updatesEmail: boolean;
  remindersEmail: boolean;
  /** The communication notice is attested: member emails are on at all. */
  memberEmailsOn: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  canManage: boolean;
}

export async function getCommunityNotificationSettings(
  caller: CallerContext,
  communityId: string,
): Promise<CommunityNotificationSettings> {
  const [r] = await call(caller, (tx) =>
    tx<
      {
        announcements_email: boolean;
        updates_email: boolean;
        reminders_email: boolean;
        member_emails_on: boolean;
        updated_at: Date | null;
        updated_by_name: string | null;
        can_manage: boolean;
      }[]
    >`select * from app.community_notification_settings(${communityId})`,
  );
  return {
    announcementsEmail: r!.announcements_email,
    updatesEmail: r!.updates_email,
    remindersEmail: r!.reminders_email,
    memberEmailsOn: r!.member_emails_on,
    updatedAt: iso(r!.updated_at),
    updatedByName: r!.updated_by_name,
    canManage: r!.can_manage,
  };
}

/** Saves one switch; returns the value the database now holds. */
export async function setCommunityEmailTopic(
  caller: CallerContext,
  input: { communityId: string; topic: CommunityEmailTopic; enabled: boolean },
): Promise<boolean> {
  const [row] = await call(caller, (tx) =>
    tx<{ enabled: boolean }[]>`select app.set_community_email_topic(${input.communityId}, ${input.topic}, ${input.enabled}) as enabled`,
  );
  return row!.enabled;
}
