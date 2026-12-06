/**
 * The rules for a collection image, shared by the browser (a quick, clear
 * message) and the server (the decision). Pure: no storage client, no
 * credentials — safe to import anywhere.
 *
 * They mirror the `collection-covers` bucket's own limits
 * (20260920160500: 5 MiB, JPG/PNG/WebP), which storage enforces on every
 * upload whatever this file says.
 */

export const COLLECTION_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** Longest side we accept. Larger than any phone camera; smaller than a decompression bomb. */
export const COLLECTION_IMAGE_MAX_DIMENSION = 12_000;

export const COLLECTION_IMAGE_ACCEPT = "image/jpeg,image/png,image/webp";

const EXTENSIONS: ReadonlyMap<string, string> = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export type CollectionImageKind = "cover" | "gallery";

export function collectionImageExtension(contentType: string): string | undefined {
  return EXTENSIONS.get(contentType);
}

/** The first problem with a chosen file, in the words the organiser sees; null when it may be uploaded. */
export function collectionImageProblem(file: { type: string; size: number }): string | null {
  if (!EXTENSIONS.has(file.type)) return "use a JPG, PNG or WebP image";
  if (file.size === 0) return "that file is empty";
  if (file.size > COLLECTION_IMAGE_MAX_BYTES) return "larger than 5 MB — try a smaller one";
  return null;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BUCKET_MARKER = "/storage/v1/object/public/collection-covers/";

/** The object path inside the bucket, from a public URL; null when the URL is not one of this bucket's. */
export function collectionImagePathFromUrl(url: string): string | null {
  if (typeof url !== "string" || url.length > 500) return null;
  const index = url.indexOf(BUCKET_MARKER);
  if (index === -1) return null;
  const path = url.slice(index + BUCKET_MARKER.length);
  return path === "" ? null : path;
}

/**
 * Whether `path` is an object this collection's own upload of this kind
 * produced. Strict on purpose: the community and collection ids must be the
 * ones given, a gallery image must be directly inside `gallery/`, and the file
 * name must be one the server could have chosen — so `..`, a second folder, or
 * another collection's id can never pass.
 *
 * A cover accepts the older `<timestamp>.<ext>` name as well as the current
 * `<timestamp>-<8 hex>.<ext>`: covers uploaded before session 87 use it.
 */
export function isCollectionImagePath(
  path: string,
  communityId: string,
  collectionId: string,
  kind: CollectionImageKind,
): boolean {
  if (!new RegExp(`^${UUID}$`).test(communityId) || !new RegExp(`^${UUID}$`).test(collectionId)) return false;
  const name = "[0-9]{10,16}(?:-[0-9a-z]{1,8})?\\.(?:jpg|png|webp)";
  const folder = kind === "gallery" ? `${communityId}/${collectionId}/gallery/` : `${communityId}/${collectionId}/`;
  return new RegExp(`^${escape(folder)}${name}$`).test(path);
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
