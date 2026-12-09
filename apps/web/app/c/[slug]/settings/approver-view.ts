/**
 * approver-view.ts — what the "Withdrawal second approver" section shows,
 * derived from the database's answers (session 39; 20261207100100). Pure, so
 * the screen's rules are unit-tested; the authority itself is decided only by
 * the database (app.set_withdrawal_approver, app.request_/decide_/
 * cancel_withdrawal_approver_change, app.set_governance_contact).
 *
 * Since 20261207100100 a community has exactly ONE second approver. The owner
 * makes the first designation once a notification contact exists; after that
 * the approver changes only through a replacement request that a different owner, admin or official who manages access
 * approves. Since 20261208100100 eligibility is the withdrawal.second_approve
 * permission (owners and legacy admins hold it by role; an official holds it
 * only if an owner gave it), never an office title.
 */

import type {
  ApproverChangeRequest,
  GovernanceContact,
  WithdrawalApproverCandidate,
  WithdrawalApproverDesignation,
} from "@kolekto/db";

type Role = "owner" | "admin" | "treasurer" | "collector" | "viewer" | "official";

const ROLE_NAMES: Record<Role, string> = {
  owner: "Owner",
  admin: "Admin",
  treasurer: "Treasurer",
  collector: "Collector",
  viewer: "Viewer",
  official: "Official",
};

/** The office a person holds: their officer title, else the role name — the same rule as app.officer_office_label. */
export function officeLabel(title: string | null | undefined, role: Role | null | undefined): string | null {
  const trimmed = title?.trim();
  if (trimmed) return trimmed;
  return role ? ROLE_NAMES[role] : null;
}

/** "Actual Name — Office Title", the one way every approver surface names an officer. */
export function personWithOffice(fullName: string, office: string | null | undefined): string {
  return office ? `${fullName} — ${office}` : fullName;
}

export interface ApproverChoice {
  userId: string;
  label: string;
}

export interface CurrentApproverView {
  designationId: string;
  userId: string;
  label: string;
  status: "active" | "not_eligible";
  statusLabel: string;
  statusHelp: string | null;
  designatedAt: string;
  designatedByName: string;
}

export interface PastApproverView {
  designationId: string;
  label: string;
  designatedAt: string;
  designatedByName: string;
  endedAt: string;
  endedByName: string | null;
}

export interface ApproverPanelState {
  current: CurrentApproverView | null;
  past: PastApproverView[];
  /** Eligible people who may be proposed or designated: never the sitting approver, never the viewer. */
  choices: ApproverChoice[];
  /** The officer told about every change, or null. */
  contact: { label: string; eligible: boolean } | null;
  pending: ApproverChangeRequest | null;
  /** Decided or cancelled requests, newest first. */
  decided: ApproverChangeRequest[];
  /** Whether an owner's own withdrawal can be approved by anyone right now. */
  hasEffectiveApprover: boolean;
  notice: "no_contact" | "none_designated" | "none_effective" | null;
  /** First designation: nobody designated yet and a contact is in place. */
  canDesignate: boolean;
  /**
   * A replacement request: an approver exists, nothing is pending, and the
   * viewer is not the sitting approver (who cannot replace themselves).
   */
  canRequestChange: boolean;
  /** Why the viewer cannot request a change, when there is a reason worth saying. */
  requestBlockedReason: string | null;
  /** No eligible administrator exists at all: the owner must invite one first. */
  needsAdmin: boolean;
}

export function approverPanelState(input: {
  history: readonly WithdrawalApproverDesignation[];
  candidates: readonly WithdrawalApproverCandidate[];
  contact: GovernanceContact | null;
  requests: readonly ApproverChangeRequest[];
  viewerUserId: string;
  /**
   * 20261212100000: the candidate list was loaded (an owner is viewing), so a
   * sitting approver missing from it no longer qualifies for a NEW
   * appointment — since 20261212100200 that means their email is not
   * confirmed (an approver who became an owner reads as not eligible
   * instead). Their approval power is unchanged; the screen asks for a
   * replacement.
   */
  candidatesLoaded?: boolean;
}): ApproverPanelState {
  const { history, candidates, contact, requests, viewerUserId } = input;

  // The database allows one active designation; take the newest if ever more.
  const active = history.find((d) => d.active) ?? null;
  const notDesignatable =
    active !== null &&
    active.eligible &&
    input.candidatesLoaded === true &&
    active.userId !== viewerUserId &&
    !candidates.some((c) => c.userId === active.userId);
  const current: CurrentApproverView | null = active
    ? {
        designationId: active.designationId,
        userId: active.userId,
        label: personWithOffice(active.fullName, active.office),
        status: active.eligible ? "active" : "not_eligible",
        statusLabel: active.eligible ? "Active" : "Not eligible",
        statusHelp: !active.eligible
          ? active.officerRole === "owner"
            ? "This person is now an owner of the community, and an owner cannot be its second approver, so they cannot approve a withdrawal another owner requests. Nobody has been chosen in their place: request a replacement."
            : "This person no longer has the second-approval permission (or their account is suspended), so they cannot approve withdrawals. Nobody has been chosen in their place: request a replacement."
          : notDesignatable
            ? "This person can still approve withdrawals, but no longer meets the rules for this role (a confirmed email is required). Request a replacement."
            : null,
        designatedAt: active.startedAt,
        designatedByName: active.designatedByName,
      }
    : null;

  const past = history
    .filter((d) => !d.active && d.endedAt !== null)
    .map<PastApproverView>((d) => ({
      designationId: d.designationId,
      label: personWithOffice(d.fullName, d.office),
      designatedAt: d.startedAt,
      designatedByName: d.designatedByName,
      endedAt: d.endedAt!,
      endedByName: d.endedByName,
    }));

  const choices = candidates
    .filter((c) => !c.designated && c.userId !== viewerUserId && c.userId !== active?.userId)
    .map<ApproverChoice>((c) => ({ userId: c.userId, label: personWithOffice(c.fullName, officeLabel(c.officerTitle, c.officerRole)) }));

  const pending = requests.find((r) => r.status === "pending") ?? null;
  const decided = requests.filter((r) => r.status !== "pending");
  const hasEffectiveApprover = current?.status === "active";

  let requestBlockedReason: string | null = null;
  if (current && !pending) {
    if (current.userId === viewerUserId) {
      requestBlockedReason = "You are the second approver, so another owner must request your replacement.";
    } else if (choices.length === 0) {
      requestBlockedReason = "There is nobody else eligible to propose. Give another official the second-approval permission first.";
    }
  }

  return {
    current,
    past,
    choices,
    contact: contact ? { label: personWithOffice(contact.fullName, contact.office), eligible: contact.eligible } : null,
    pending,
    decided,
    hasEffectiveApprover,
    notice: contact === null ? "no_contact" : current === null ? "none_designated" : hasEffectiveApprover ? null : "none_effective",
    canDesignate: current === null && contact !== null && contact.eligible && choices.length > 0,
    canRequestChange: current !== null && pending === null && current.userId !== viewerUserId && choices.length > 0,
    requestBlockedReason,
    needsAdmin: candidates.filter((c) => c.userId !== viewerUserId).length === 0,
  };
}

/** One line for a request: "Previous — Office → Proposed — Office". */
export function requestSummary(r: Pick<ApproverChangeRequest, "currentName" | "currentOffice" | "proposedName" | "proposedOffice">): string {
  return `${personWithOffice(r.currentName, r.currentOffice)} → ${personWithOffice(r.proposedName, r.proposedOffice)}`;
}

export const REQUEST_STATUS_LABEL: Record<ApproverChangeRequest["status"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** Friendly text for the database's refusal codes. */
export function approverErrorMessage(code: string): string {
  switch (code) {
    case "FORBIDDEN":
      return "You do not have permission to do that. Only community owners manage the second approver; owners, admins and officials who manage access decide replacement requests.";
    case "WITHDRAWAL_APPROVER_NOT_ELIGIBLE":
      return "That person cannot be the second approver. Only a current admin of this community, or an official given the second-approval permission, with an active account and a confirmed email, can be chosen — never an owner.";
    case "WITHDRAWAL_APPROVER_OWNER":
    case "WITHDRAWAL_APPROVER_MAIN_OWNER":
      return "An owner of the community cannot be its second approver. Choose an admin or an official with the second-approval permission.";
    case "WITHDRAWAL_APPROVER_SELF":
      return "You cannot choose yourself: nobody approves their own withdrawal or their own appointment.";
    case "WITHDRAWAL_APPROVER_SELF_REPLACE":
      return "You are the second approver, so another owner must request your replacement.";
    case "WITHDRAWAL_APPROVER_NOT_DESIGNATED":
      return "That designation has already ended. Reload to see the current approver.";
    case "WITHDRAWAL_APPROVER_ALREADY_DESIGNATED":
      return "That person is already the second approver.";
    case "WITHDRAWAL_APPROVER_CHANGE_NEEDS_APPROVAL":
      return "A second approver is already in place. To change them, request a replacement for another officer to approve.";
    case "WITHDRAWAL_APPROVER_NONE":
      return "There is no second approver to replace yet. Designate one first.";
    case "CHANGE_PENDING":
      return "A replacement request is already waiting for approval. Decide or cancel it first.";
    case "NOT_PENDING":
      return "That request has already been decided or cancelled. Reload to see where it stands.";
    case "REASON_REQUIRED":
      return "Give the reason for the change (10 to 500 characters).";
    case "SECOND_APPROVER_REQUIRED":
      return "You made this request, so a different owner or admin (or an official who manages access) must approve it.";
    case "INDEPENDENT_APPROVER_REQUIRED":
      return "You are the person proposed, so a different owner or admin (or an official who manages access) must approve this request.";
    case "APPROVER_CHANGED_SINCE":
      return "The second approver changed after this request was made. Reject it and make a new request.";
    case "REQUESTER_NO_LONGER_OWNER":
      return "The person who made this request is no longer an owner, so it cannot be approved. Reject it and make a new request.";
    case "GOVERNANCE_CONTACT_REQUIRED":
      return "Choose the officer to notify about second-approver changes first.";
    case "GOVERNANCE_CONTACT_NOT_ELIGIBLE":
      return "That person cannot be the notification contact. Choose a current officer of this community with an active account.";
    default:
      return "The second approver could not be changed. Reload and try again.";
  }
}
