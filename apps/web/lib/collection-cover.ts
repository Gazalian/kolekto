import "server-only";

import { loadConfig, loadServiceRoleKey } from "@kolekto/config";
import { createClient } from "@supabase/supabase-js";

/**
 * Removing a collection's flyer or gallery image (§33).
 *
 * SERVER ONLY, and the file is what makes that non-negotiable: deleting from
 * the bucket uses the service role, which bypasses RLS entirely. It never
 * reaches a browser — `loadConfig` reads it from a server-only variable, and
 * the `server-only` import above turns a mistaken client import into a build
 * error rather than a leaked key.
 */

const BUCKET = "collection-covers";

function serviceClient() {
  // loadServiceRoleKey throws if it is ever reached from a browser (SEC-15).
  // Obtaining the key is a deliberate act here rather than a field on the
  // configuration object every page already reads.
  return createClient(loadConfig().supabaseUrl, loadServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// Uploading moved to lib/collection-image-upload.ts (session 87): the browser
// now sends the bytes straight to storage on a one-time signed URL, because a
// server action's body limit refused any photograph over 1 MB.

/**
 * Removes a flyer that this collection owns.
 *
 * The path is derived from the stored URL and checked against the collection it
 * is supposed to belong to before anything is deleted — a URL is client-supplied
 * text, and deleting by whatever path it names would let one collection remove
 * another's image.
 */
export async function removeCollectionCover(
  communityId: string,
  collectionId: string,
  url: string,
): Promise<{ error?: string }> {
  const marker = `/${BUCKET}/`;
  const index = url.indexOf(marker);
  if (index === -1) return { error: "That image does not belong to this collection." };

  const path = url.slice(index + marker.length);
  if (!path.startsWith(`${communityId}/${collectionId}/`)) {
    return { error: "That image does not belong to this collection." };
  }

  const { error } = await serviceClient().storage.from(BUCKET).remove([path]);
  if (error) return { error: "The image could not be removed. Try again." };
  return {};
}
