"use server";

import {
  attestCommunityNotice,
  cancelApproverChange,
  createOfficerInvitation,
  DatabaseError,
  decideApproverChange,
  endOfficerTerm,
  requestApproverChange,
  revokeCommunityNotice,
  revokeOfficerInvitation,
  setCommunityLogo,
  setCommunityPublicPage,
  setGovernanceContact,
  setWithdrawalApprover,
  updateCommunityProfile,
} from "@kolekto/db";
import { approverErrorMessage } from "./approver-view.ts";
import { createOfficerInvitationSchema, updateCommunityProfileSchema } from "@kolekto/validation";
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

export async function createOfficerInvitationAction(
  slug: string,
  communityId: string,
  formData: FormData,
): Promise<ActionResult & { token?: string }> {
  const parsed = createOfficerInvitationSchema.safeParse({
    communityId,
    role: formData.get("role"),
    title: formData.get("title") || undefined,
    inviteeName: formData.get("inviteeName") || undefined,
    inviteePhoneE164: formData.get("inviteePhoneE164") || undefined,
    inviteeEmail: formData.get("inviteeEmail") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const caller = await requireCallerContext();
  try {
    const { token } = await createOfficerInvitation(caller, parsed.data);
    revalidatePath(`/c/${slug}/settings`);
    return { ok: true, token };
  } catch (error) {
    return { error: messageFrom(error, "Could not create the invitation") };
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

/** D-J: owner-only. The database refuses anyone else, and a page without its contact details (app.set_community_public_page). */
export async function setCommunityPublicPageAction(slug: string, communityId: string, published: boolean): Promise<ActionResult> {
  if (typeof published !== "boolean") return { error: "Could not update the public page" };
  const caller = await requireCallerContext();
  try {
    await setCommunityPublicPage(caller, { communityId, published });
  } catch (error) {
    if (error instanceof DatabaseError && error.code === "FORBIDDEN") {
      return { error: "Only the community owner can change the public page." };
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
