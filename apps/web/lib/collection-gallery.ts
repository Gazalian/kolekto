import "server-only";

import { loadConfig, loadServiceRoleKey } from "@kolekto/config";
import { createClient } from "@supabase/supabase-js";

/**
 * Uploading one image to a fundraiser's gallery (20261201100000).
 *
 * The same media path as `collection-cover.ts` and `item-image.ts`: server
 * only, service role, validated type and size, a storage path the caller
 * cannot choose. Objects land under `<community>/<collection>/gallery/`, which
 * is inside the folder `app.set_collection_gallery` accepts — so only an
 * image this collection's own upload produced can ever be attached.
 *
 * Removal reuses `removeCollectionCover`, which accepts any object in this
 * collection's folder: a gallery image and a former cover are both that.
 */

const BUCKET = "collection-covers";

const ALLOWED = new Map<string, string>([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const MAX_BYTES = 5 * 1024 * 1024;

function serviceClient() {
  return createClient(loadConfig().supabaseUrl, loadServiceRoleKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function uploadGalleryImage(
  communityId: string,
  collectionId: string,
  file: File,
): Promise<{ url?: string; error?: string }> {
  const extension = ALLOWED.get(file.type);
  if (!extension) return { error: "Upload a JPG, PNG or WebP image." };
  if (file.size === 0) return { error: "That file is empty." };
  if (file.size > MAX_BYTES) return { error: "That image is larger than 5 MB. Try a smaller one." };

  const suffix = Math.random().toString(36).slice(2, 8);
  const path = `${communityId}/${collectionId}/gallery/${Date.now()}-${suffix}.${extension}`;
  const supabase = serviceClient();

  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    contentType: file.type,
    cacheControl: "3600",
    upsert: false,
  });
  if (error) return { error: "The image could not be uploaded. Try again." };

  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  return { url: data.publicUrl };
}
