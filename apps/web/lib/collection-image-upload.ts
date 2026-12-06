import "server-only";

import { randomUUID } from "node:crypto";
import { loadConfig, loadServiceRoleKey } from "@kolekto/config";
import { createClient } from "@supabase/supabase-js";
import {
  COLLECTION_IMAGE_MAX_BYTES,
  collectionImageExtension,
  collectionImagePathFromUrl,
  isCollectionImagePath,
  type CollectionImageKind,
} from "./collection-image-rules.ts";

/**
 * A collection's cover and a fundraiser's gallery, uploaded straight to
 * storage (session 87).
 *
 * ── WHY THE BYTES NO LONGER PASS THROUGH A SERVER ACTION ────────────────────
 *
 * Until now the browser posted each image to a server action as FormData, and
 * the action uploaded it with the service role. A server action's request body
 * is capped (1 MB by default), so any photograph larger than that — most phone
 * photos — failed with "Body exceeded 1 MB limit" before any of our code ran,
 * and the gallery editor broke. Raising the cap would only move the limit and
 * push every image through the web server twice.
 *
 * ── HOW IT WORKS NOW ────────────────────────────────────────────────────────
 *
 *   1. `prepareCollectionImageUpload` — called from a server action that has
 *      already checked the caller may edit this collection. It validates the
 *      declared type and size, chooses the object path (never the browser),
 *      and asks storage for a one-time signed upload URL for exactly that path.
 *   2. The browser PUTs the bytes to that URL. The token is single-use and
 *      names one path, so it cannot write anywhere else or twice. The bucket
 *      still enforces its own 5 MiB and JPG/PNG/WebP limits on the upload.
 *   3. `confirmCollectionImage` — called before anything is attached. It
 *      re-derives the path from the URL, checks it is inside THIS collection's
 *      folder for this kind of image, and asks storage whether the object
 *      really exists with an allowed type and size. A URL for an upload that
 *      never finished is refused, so a row never points at nothing.
 *
 * The service role stays here, server-only (`server-only` above; SEC-15). The
 * browser receives a signed URL for one object, never a credential.
 */

const BUCKET = "collection-covers";

function serviceClient() {
  return createClient(loadConfig().supabaseUrl, loadServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function folderFor(communityId: string, collectionId: string, kind: CollectionImageKind): string {
  return kind === "gallery" ? `${communityId}/${collectionId}/gallery/` : `${communityId}/${collectionId}/`;
}

export interface PreparedImageUpload {
  /** Where the browser PUTs the bytes. One object, one use. */
  signedUrl: string;
  /** The public URL the object will have once uploaded — what gets attached. */
  publicUrl: string;
}

export async function prepareCollectionImageUpload(
  communityId: string,
  collectionId: string,
  kind: CollectionImageKind,
  file: { contentType: string; size: number },
): Promise<{ upload?: PreparedImageUpload; error?: string }> {
  const extension = collectionImageExtension(file.contentType);
  if (!extension) return { error: "Upload a JPG, PNG or WebP image." };
  if (!Number.isInteger(file.size) || file.size <= 0) return { error: "That file is empty." };
  if (file.size > COLLECTION_IMAGE_MAX_BYTES) return { error: "That image is larger than 5 MB. Try a smaller one." };

  // Named by the server: a client-supplied filename never decides a path.
  const path = `${folderFor(communityId, collectionId, kind)}${Date.now()}-${randomUUID().slice(0, 8)}.${extension}`;
  const storage = serviceClient().storage.from(BUCKET);
  const { data, error } = await storage.createSignedUploadUrl(path);
  if (error || !data) return { error: "The upload could not be started. Try again." };

  return { upload: { signedUrl: data.signedUrl, publicUrl: storage.getPublicUrl(path).data.publicUrl } };
}

/**
 * Whether `url` is an image that was really uploaded into this collection's
 * own folder for `kind`. Run before attaching; never trusts the browser's
 * word that an upload finished.
 */
export async function confirmCollectionImage(
  communityId: string,
  collectionId: string,
  kind: CollectionImageKind,
  url: string,
): Promise<{ error?: string }> {
  const path = collectionImagePathFromUrl(url);
  if (!path || !isCollectionImagePath(path, communityId, collectionId, kind)) {
    return { error: "That image does not belong to this collection." };
  }

  const { data, error } = await serviceClient().storage.from(BUCKET).info(path);
  if (error || !data) return { error: "That image did not finish uploading. Try again." };

  const info = data as { size?: number; contentType?: string };
  if (!info.contentType || !collectionImageExtension(info.contentType)) {
    return { error: "Upload a JPG, PNG or WebP image." };
  }
  if (typeof info.size !== "number" || info.size <= 0 || info.size > COLLECTION_IMAGE_MAX_BYTES) {
    return { error: "That image is larger than 5 MB. Try a smaller one." };
  }
  return {};
}

/**
 * Deletes gallery objects of this collection that nothing references and that
 * are older than `olderThanMs` — uploads abandoned between the PUT and the
 * save (a closed tab, a dropped connection).
 *
 * Only this collection's own `gallery/` folder is listed, and `referenced` is
 * what the DATABASE holds for this collection — so an image another collection
 * uses can never be reached (each collection only ever references its own
 * folder: `app.set_collection_gallery`). The age threshold keeps an upload that
 * is still on its way to being saved, in another tab, out of reach.
 *
 * Best effort: a failure leaves an unreferenced object, never a broken page.
 */
export async function sweepAbandonedGalleryUploads(
  communityId: string,
  collectionId: string,
  referenced: readonly string[],
  olderThanMs = 24 * 60 * 60 * 1000,
): Promise<number> {
  const folder = `${communityId}/${collectionId}/gallery`;
  const storage = serviceClient().storage.from(BUCKET);
  const { data, error } = await storage.list(folder, { limit: 100 });
  if (error || !data) return 0;

  const keep = new Set(referenced.map((url) => collectionImagePathFromUrl(url)).filter(Boolean));
  const cutoff = Date.now() - olderThanMs;
  const stale = data
    .filter((object) => object.id !== null) // folders have no id
    .map((object) => ({ path: `${folder}/${object.name}`, created: Date.parse(object.created_at ?? "") }))
    .filter(({ path, created }) => !keep.has(path) && Number.isFinite(created) && created < cutoff)
    .map(({ path }) => path);
  if (stale.length === 0) return 0;

  const { error: removeError } = await storage.remove(stale);
  return removeError ? 0 : stale.length;
}
