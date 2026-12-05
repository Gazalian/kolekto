import "server-only";

import { randomUUID } from "node:crypto";
import { loadConfig, loadServiceRoleKey } from "@kolekto/config";
import { createClient } from "@supabase/supabase-js";
import { COMMUNITY_LOGO_MAX_BYTES, communityLogoExtension, communityLogoPathFromUrl, isCommunityLogoPath } from "./community-logo-rules.ts";

/**
 * The community picture, uploaded straight to storage (20261207100000).
 *
 * Same shape as collection images (lib/collection-image-upload.ts):
 *
 *   1. `prepareCommunityLogoUpload` — called from a server action that has
 *      already checked the caller may edit THIS community's profile. Validates
 *      the declared type and size, chooses the object path (never the
 *      browser) and asks storage for a one-time signed upload URL for exactly
 *      that path.
 *   2. The browser PUTs the bytes to that URL. The token names one object and
 *      is single-use; the bucket still enforces its own 2 MiB and JPG/PNG/WebP
 *      limits.
 *   3. `confirmCommunityLogo` — before anything is saved: the URL must be in
 *      this community's folder, and storage must hold the object with an
 *      allowed type and size. `app.set_community_logo` re-checks the URL shape.
 *
 * The service role stays here, server-only (SEC-15). The browser receives a
 * signed URL for one object, never a credential.
 */

const BUCKET = "community-logos";

function serviceClient() {
  return createClient(loadConfig().supabaseUrl, loadServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function prepareCommunityLogoUpload(
  communityId: string,
  file: { contentType: string; size: number },
): Promise<{ upload?: { signedUrl: string; publicUrl: string }; error?: string }> {
  const extension = communityLogoExtension(file.contentType);
  if (!extension) return { error: "Upload a JPG, PNG or WebP image." };
  if (!Number.isInteger(file.size) || file.size <= 0) return { error: "That file is empty." };
  if (file.size > COMMUNITY_LOGO_MAX_BYTES) return { error: "That image is larger than 2 MB. Try a smaller one." };

  // Named by the server: a client-supplied filename never decides a path.
  const path = `${communityId}/${randomUUID()}.${extension}`;
  const storage = serviceClient().storage.from(BUCKET);
  const { data, error } = await storage.createSignedUploadUrl(path);
  if (error || !data) return { error: "The upload could not be started. Try again." };
  return { upload: { signedUrl: data.signedUrl, publicUrl: storage.getPublicUrl(path).data.publicUrl } };
}

/** Whether `url` is a picture really uploaded into this community's own folder. Never trusts the browser. */
export async function confirmCommunityLogo(communityId: string, url: string): Promise<{ error?: string }> {
  const path = communityLogoPathFromUrl(url);
  if (!path || !isCommunityLogoPath(path, communityId)) return { error: "That picture does not belong to this community." };

  const { data, error } = await serviceClient().storage.from(BUCKET).info(path);
  if (error || !data) return { error: "That picture did not finish uploading. Try again." };
  const info = data as { size?: number; contentType?: string };
  if (!info.contentType || !communityLogoExtension(info.contentType)) return { error: "Upload a JPG, PNG or WebP image." };
  if (typeof info.size !== "number" || info.size <= 0 || info.size > COMMUNITY_LOGO_MAX_BYTES) {
    return { error: "That image is larger than 2 MB. Try a smaller one." };
  }
  return {};
}

/** Deletes a picture only if it sits in this community's own folder; a URL is client-reachable text. Best effort. */
export async function removeCommunityLogo(communityId: string, url: string): Promise<void> {
  const path = communityLogoPathFromUrl(url);
  if (!path || !isCommunityLogoPath(path, communityId)) return;
  await serviceClient().storage.from(BUCKET).remove([path]);
}
