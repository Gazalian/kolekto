"use server";

import {
  attestCommunityNotice,
  cancelApproverChange,
  cancelOwnershipSuccession,
  createOfficerInvitation,
  createOfficialInvitation,
  DatabaseError,
  decideApproverChange,
  endOfficerTerm,
  nominateOwnershipSuccessor,
  requestApproverChange,
  respondOwnershipSuccession,
  revokeCommunityNotice,
  revokeOfficerInvitation,
  setCommunityEmailTopic,
  setCommunityLogo,
  setCommunityPublicPage,
  setGovernanceContact,
  setOfficialAccess,
  setWithdrawalApprover,
  updateCommunityProfile,
} from "@kolekto/db";
import { approverErrorMessage } from "./approver-view.ts";
import { successionErrorMessage } from "./succession-view.ts";
import {
  createOfficerInvitationSchema,
  createOfficialInvitationSchema,
  setOfficialAccessSchema,
  updateCommunityProfileSchema,
} from "@kolekto/validation";
import { revalidatePath } from "next/cache";
import { requireCallerContext } from "../../../../lib/caller.ts";
import { confirmCommunityLogo, prepareCommunityLogoUpload, removeCommunityLogo } from "../../../../lib/community-logo.ts";
import { getCommunityAccess, hasPermission } from "../../../../lib/permissions.ts";

export interface ActionResult {
  error?: string;
  ok?: boolean;
}

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof DatabaseError ? error.message : fallback;
}

export async function updateCommunityProfileAction(slug: string, formData: FormData): Promise<ActionResult> {
  const parsed = updateCommunityProfileSchema.safeParse({
    communityId: formData.get("communityId"),
    name: formData.get("name"),
    description: formData.get("description") || undefined,
    locationState: formData.get("locationState") || undefined,
    locationCity: formData.get("locationCity") || undefined,
    institution: formData.get("institution") || undefined,
    contactEmail: formData.get("contactEmail") || undefined,
    contactPhoneE164: formData.get("contactPhoneE164") || undefined,
    contactWhatsappE164: formData.get("contactWhatsappE164") || undefined,
    showOfficersPublicly: formData.get("showOfficersPublicly") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const caller = await requireCallerContext();
  try {
    await updateCommunityProfile(caller, parsed.data);
  } catch (error) {
    return { error: messageFrom(error, "Could not update the community profile") };
  }
  // Contact details are read live by the public community and collection pages.
  revalidateCommunityIdentity(slug);
  return { ok: true };
}

// ── Community picture (20261207100000) ───────────────────────────────────────
// Direct-to-storage: the server signs a one-time URL for a path it chooses,
// the browser PUTs the bytes there, then the server confirms the object and
// saves it. The bytes never pass through a server action. Every step checks
// community.edit_profile; app.set_community_logo checks it again and pins the
// URL to this community's folder.

const COMMUNITY_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function mayEditProfile(communityId: string): Promise<boolean> {
  if (!COMMUNITY_UUID.test(String(communityId))) return false;
  return hasPermission(await getCommunityAccess(communityId), "community.edit_profile");
}

function revalidateCommunityIdentity(slug: string) {
  revalidatePath(`/c/${slug}`, "layout");
  revalidatePath(`/${slug}`, "layout");
  revalidatePath("/communities");
}

export async function prepareCommunityLogoUploadAction(
  communityId: string,
  input: { contentType: string; size: number },
): Promise<ActionResult & { signedUrl?: string; publicUrl?: string }> {
  if (typeof input?.contentType !== "string" || typeof input?.size !== "number") return { error: "Choose a picture to upload." };
  if (!(await mayEditProfile(communityId))) return { error: "You do not have permission to change this community's picture." };
  const prepared = await prepareCommunityLogoUpload(communityId, { contentType: input.contentType, size: input.size });
  if (prepared.error || !prepared.upload) return { error: prepared.error ?? "The upload could not be started. Try again." };
  return { ok: true, signedUrl: prepared.upload.signedUrl, publicUrl: prepared.upload.publicUrl };
}

/** Saves an uploaded picture, then deletes the one it replaced. If saving fails, the new upload is taken back out. */
export async function saveCommunityLogoAction(slug: string, communityId: string, url: string): Promise<ActionResult & { url?: string }> {
  if (typeof url !== "string") return { error: "Choose a picture to upload." };
  if (!(await mayEditProfile(communityId))) return { error: "You do not have permission to change this community's picture." };
  const confirmed = await confirmCommunityLogo(communityId, url);
  if (confirmed.error) return { error: confirmed.error };

  const caller = await requireCallerContext();
  let previous: string | null;
  try {
    previous = await setCommunityLogo(caller, communityId, url);
  } catch (error) {
    await removeCommunityLogo(communityId, url);
    return { error: messageFrom(error, "The picture could not be saved. Try again.") };
  }
  if (previous && previous !== url) await removeCommunityLogo(communityId, previous);
  revalidateCommunityIdentity(slug);
  return { ok: true, url };
}

export async function removeCommunityLogoAction(slug: string, communityId: string): Promise<ActionResult> {
  if (!(await mayEditProfile(communityId))) return { error: "You do not have permission to change this community's picture." };
  const caller = await requireCallerContext();
  let previous: string | null;
  try {
    previous = await setCommunityLogo(caller, communityId, null);
  } catch (error) {
    return { error: messageFrom(error, "The picture could not be removed. Try again.") };
  }
  // The row is cleared first: a stray object is wasted storage, a row pointing
  // at a deleted object is a broken image.
  if (previous) await removeCommunityLogo(communityId, previous);
  revalidateCommunityIdentity(slug);
  return { ok: true };
}

// ── Permission-based officials (20261208100100) ─────────────────────────────
// The browser sends a title and a list of permission keys; the database
// decides whether the caller may give each one (owner: any grantable
// permission; an official who manages access: only within the scope an owner
// set), never to themself or an owner, and re-checks at acceptance.

function officialAccessFailure(error: unknown, fallback: string): ActionResult {
  if (!(error instanceof DatabaseError)) return { error: fallback };
  switch (error.code) {
    case "OUTSIDE_DELEGATION_SCOPE":
      return { error: "You can only give or remove permissions an owner has allowed you to hand on." };
    case "NOT_GRANTABLE":
      return { error: "One of those permissions belongs to owners only and cannot be given to an official." };
    case "NOT_DELEGABLE_SCOPE":
      return { error: "Starting withdrawals, second approval and managing access can never be handed on by a delegate." };
    case "SCOPE_WITHOUT_DELEGATE":
      return { error: "Choose what someone may hand on only when they can manage officials' access." };
    case "OWNER_ONLY":
      return { error: "Only an owner can change what an official may hand on to others." };
    case "SELF_ACCESS":
      return { error: "You cannot change your own access. Ask an owner." };
    case "OWNER_ACCESS_FIXED":
      return { error: "An owner's access cannot be changed here." };
    case "PEER_ADMIN":
      return { error: "Only an owner can change or remove someone who also manages officials' access." };
    case "TITLE_REQUIRED":
      return { error: "Give an office or title of 2 to 60 characters." };
    case "TERM_ENDED":
    case "NOT_FOUND":
      return { error: "That official is no longer active. Reload to see the current team." };
    case "FORBIDDEN":
      return { error: "You do not have permission to manage officials' access in this community." };
    default:
      return { error: messageFrom(error, fallback) };
  }
}

export async function createOfficialInvitationAction(
  slug: string,
  input: {
    communityId: string;
    title: string;
    permissions: string[];
    delegationScope?: string[];
    inviteeName: string;
    inviteeEmail?: string;
    inviteePhoneE164?: string;
  },
): Promise<ActionResult & { token?: string }> {
  const parsed = createOfficialInvitationSchema.safeParse({
    ...input,
    inviteeEmail: input?.inviteeEmail?.trim() || undefined,
    inviteePhoneE164: input?.inviteePhoneE164?.trim() || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  const caller = await requireCallerContext();
  try {
    const { token } = await createOfficialInvitation(caller, parsed.data);
    revalidatePath(`/c/${slug}/settings`);
    return { ok: true, token };
  } catch (error) {
    return officialAccessFailure(error, "Could not create the invitation");
  }
}

/** Co-owner invitations keep the predefined owner role (full control, by design). */
export async function createOwnerInvitationAction(
  slug: string,
  input: { communityId: string; title?: string; inviteeName?: string; inviteeEmail?: string; inviteePhoneE164?: string },
): Promise<ActionResult & { token?: string }> {
  const parsed = createOfficerInvitationSchema.safeParse({
    communityId: input?.communityId,
    role: "owner",
    title: input?.title?.trim() || undefined,
    inviteeName: input?.inviteeName?.trim() || undefined,
    inviteeEmail: input?.inviteeEmail?.trim() || undefined,
    inviteePhoneE164: input?.inviteePhoneE164?.trim() || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  const caller = await requireCallerContext();
  try {
    const { token } = await createOfficerInvitation(caller, parsed.data);
    revalidatePath(`/c/${slug}/settings`);
    return { ok: true, token };
  } catch (error) {
    return { error: messageFrom(error, "Could not create the invitation") };
  }
}

export async function setOfficialAccessAction(
  slug: string,
  input: { officerTermId: string; title: string; permissions: string[]; delegationScope?: string[] | undefined },
): Promise<ActionResult & { officerTermId?: string }> {
  const parsed = setOfficialAccessSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
  const caller = await requireCallerContext();
  let officerTermId: string;
  try {
    officerTermId = await setOfficialAccess(caller, parsed.data);
  } catch (error) {
    return officialAccessFailure(error, "The changes could not be saved. Nothing was changed.");
  }
  revalidatePath(`/c/${slug}`, "layout");
  return { ok: true, officerTermId };
}

// ── Community email switches (20261208100200) ───────────────────────────────

export async function setCommunityEmailTopicAction(
  slug: string,
  communityId: string,
  topic: string,
  enabled: boolean,
): Promise<ActionResult & { enabled?: boolean }> {
  if (!COMMUNITY_UUID.test(String(communityId)) || typeof enabled !== "boolean" || !["announcements", "updates", "reminders"].includes(topic)) {
    return { error: "That setting could not be saved." };
  }
  const caller = await requireCallerContext();
  try {
    const saved = await setCommunityEmailTopic(caller, {
      communityId,
      topic: topic as "announcements" | "updates" | "reminders",
      enabled,
    });
    revalidatePath(`/c/${slug}/settings`);
    return { ok: true, enabled: saved };
  } catch (error) {
    if (error instanceof DatabaseError && (error.code === "FORBIDDEN" || error.sqlState === "42501")) {
      return { error: "You do not have permission to change member email settings." };
    }
    return { error: messageFrom(error, "That setting could not be saved. Try again.") };
  }
}

export async function revokeOfficerInvitationAction(slug: string, invitationId: string): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await revokeOfficerInvitation(caller, invitationId);
  } catch (error) {
    return { error: messageFrom(error, "Could not revoke the invitation") };
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

export async function endOfficerTermAction(slug: string, officerTermId: string, reason?: string): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await endOfficerTerm(caller, officerTermId, reason);
  } catch (error) {
    return { error: messageFrom(error, "Could not end this officer's term") };
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

/** Owner/admin confirms the community communication notice. Re-checked by the database (communication.attest_notice). */
export async function attestCommunityNoticeAction(slug: string, communityId: string): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await attestCommunityNotice(caller, communityId);
  } catch (error) {
    return { error: messageFrom(error, "Could not confirm the member notice") };
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

/** Withdraw the confirmation: community emails stop being queued until it is confirmed again. */
export async function revokeCommunityNoticeAction(slug: string, communityId: string): Promise<ActionResult> {
  const caller = await requireCallerContext();
  try {
    await revokeCommunityNotice(caller, communityId, "other");
  } catch (error) {
    return { error: messageFrom(error, "Could not withdraw the member notice") };
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

// ── Withdrawal second approver (session 39; 20261207100100) ──────────────────
// One approver per community. The owner makes the FIRST designation once a
// notification contact exists; after that the approver changes only through
// a replacement request that a different owner or admin approves. Every rule
// is enforced by the database functions; nothing here grants authority.
// Inputs are checked only for shape.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function approverFailure(error: unknown): ActionResult {
  if (!(error instanceof DatabaseError)) return { error: approverErrorMessage("UNKNOWN") };
  // These two carry a plain sentence the database wrote for people (e.g. "that person is already the second approver").
  if ((error.code === "INVALID_INPUT" || error.code === "NOT_FOUND") && error.message.trim() !== "") {
    const text = error.message.trim();
    return { error: text.charAt(0).toUpperCase() + text.slice(1) + (/[.!?]$/.test(text) ? "" : ".") };
  }
  return { error: approverErrorMessage(error.code) };
}

/** First designation only (the database refuses any other use). */
export async function designateWithdrawalApproverAction(slug: string, communityId: string, userId: string): Promise<ActionResult> {
  if (!UUID.test(String(communityId)) || !UUID.test(String(userId))) return { error: "Choose a person." };
  const caller = await requireCallerContext();
  try {
    await setWithdrawalApprover(caller, { communityId, userId, active: true });
  } catch (error) {
    return approverFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

/** Owner only: the officer told whenever the second approver changes. */
export async function setGovernanceContactAction(slug: string, communityId: string, userId: string): Promise<ActionResult> {
  if (!UUID.test(String(communityId)) || !UUID.test(String(userId))) return { error: "Choose an officer." };
  const caller = await requireCallerContext();
  try {
    await setGovernanceContact(caller, { communityId, userId });
  } catch (error) {
    return approverFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

export async function requestApproverChangeAction(
  slug: string,
  communityId: string,
  proposedUserId: string,
  reason: string,
): Promise<ActionResult> {
  if (!UUID.test(String(communityId)) || !UUID.test(String(proposedUserId))) return { error: "Choose the proposed approver." };
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (trimmed.length < 10 || trimmed.length > 500) return { error: "Give the reason for the change (10 to 500 characters)." };
  const caller = await requireCallerContext();
  try {
    await requestApproverChange(caller, { communityId, proposedUserId, reason: trimmed });
  } catch (error) {
    return approverFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

export async function decideApproverChangeAction(slug: string, requestId: string, approve: boolean, note?: string): Promise<ActionResult & { outcome?: "approved" | "rejected" }> {
  if (!UUID.test(String(requestId)) || typeof approve !== "boolean") return { error: "That request could not be found." };
  const trimmed = typeof note === "string" && note.trim() !== "" ? note.trim().slice(0, 500) : undefined;
  const caller = await requireCallerContext();
  let outcome: "approved" | "rejected";
  try {
    outcome = await decideApproverChange(caller, { requestId, approve, note: trimmed });
  } catch (error) {
    return approverFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true, outcome };
}

export async function cancelApproverChangeAction(slug: string, requestId: string): Promise<ActionResult> {
  if (!UUID.test(String(requestId))) return { error: "That request could not be found." };
  const caller = await requireCallerContext();
  try {
    await cancelApproverChange(caller, requestId);
  } catch (error) {
    return approverFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

/** D-J: holders of community.manage_public_page (owners by default). The database refuses anyone else, and a page without its contact details (app.set_community_public_page). */
export async function setCommunityPublicPageAction(slug: string, communityId: string, published: boolean): Promise<ActionResult> {
  if (typeof published !== "boolean") return { error: "Could not update the public page" };
  const caller = await requireCallerContext();
  try {
    await setCommunityPublicPage(caller, { communityId, published });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "FORBIDDEN") {
      return { error: "You do not have permission to publish or unpublish this community's public page." };
    }
    if (error instanceof DatabaseError && error.code === "PUBLIC_CONTACT_REQUIRED") {
      return { error: "Add the community's contact email, phone and WhatsApp number in the profile above, then publish." };
    }
    return { error: messageFrom(error, "Could not update the public page") };
  }
  revalidatePath(`/c/${slug}/settings`);
  revalidatePath(`/${slug}`, "layout");
  return { ok: true };
}

// ── Ownership succession (20261212100000) ────────────────────────────────────
// The last owner nominates a successor; the successor accepts or declines;
// any current owner may withdraw a pending hand-over. Every rule — who may
// nominate, who is eligible, everything re-checked at acceptance — is the
// database's. Inputs are checked only for shape.

function successionFailure(error: unknown): ActionResult {
  return { error: successionErrorMessage(error instanceof DatabaseError ? error.code : "UNKNOWN") };
}

export async function nominateOwnershipSuccessorAction(slug: string, communityId: string, successorUserId: string): Promise<ActionResult> {
  if (!UUID.test(String(communityId)) || !UUID.test(String(successorUserId))) return { error: "Choose a successor." };
  const caller = await requireCallerContext();
  try {
    await nominateOwnershipSuccessor(caller, { communityId, successorUserId });
  } catch (error) {
    return successionFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}

export async function respondOwnershipSuccessionAction(
  slug: string,
  successionId: string,
  accept: boolean,
): Promise<ActionResult & { outcome?: "accepted" | "declined" }> {
  if (!UUID.test(String(successionId)) || typeof accept !== "boolean") return { error: successionErrorMessage("NOT_FOUND") };
  const caller = await requireCallerContext();
  let outcome: "accepted" | "declined";
  try {
    outcome = await respondOwnershipSuccession(caller, { successionId, accept });
  } catch (error) {
    return successionFailure(error);
  }
  // Ownership moved: every page of this community reads access afresh.
  revalidatePath(`/c/${slug}`, "layout");
  return { ok: true, outcome };
}

export async function cancelOwnershipSuccessionAction(slug: string, successionId: string): Promise<ActionResult> {
  if (!UUID.test(String(successionId))) return { error: successionErrorMessage("NOT_FOUND") };
  const caller = await requireCallerContext();
  try {
    await cancelOwnershipSuccession(caller, successionId);
  } catch (error) {
    return successionFailure(error);
  }
  revalidatePath(`/c/${slug}/settings`);
  return { ok: true };
}
