/**
 * Pure rules for the community picture (20261207100000), shared by the
 * browser check, the server upload and their tests. The database pins the
 * same shape in app.set_community_logo.
 */

export const COMMUNITY_LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const COMMUNITY_LOGO_ACCEPT = "image/jpeg,image/png,image/webp";

const EXTENSIONS = new Map<string, "jpg" | "png" | "webp">([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export function communityLogoExtension(contentType: string): "jpg" | "png" | "webp" | undefined {
  return EXTENSIONS.get(contentType);
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const BUCKET_MARKER = "/storage/v1/object/public/community-logos/";

/** The object path inside the bucket, from a public URL; null when the URL is not one of this bucket's. */
export function communityLogoPathFromUrl(url: string): string | null {
  if (typeof url !== "string" || url.length > 500) return null;
  const index = url.indexOf(BUCKET_MARKER);
  if (index === -1) return null;
  const path = url.slice(index + BUCKET_MARKER.length);
  return path === "" ? null : path;
}

/**
 * Whether `path` is an object this community's own upload produced:
 * `{communityId}/{uuid}.{jpg|png|webp}` and nothing else — so `..`, a second
 * folder or another community's id can never pass.
 */
export function isCommunityLogoPath(path: string, communityId: string): boolean {
  if (!new RegExp(`^${UUID}$`).test(communityId)) return false;
  return new RegExp(`^${communityId}/${UUID}\.(?:jpg|png|webp)$`).test(path);
}

/**
 * A picture the pages may render: one in this deployment's community-logos
 * bucket (http in local development, https elsewhere), or a legacy https URL
 * stored before uploads existed. Never another scheme.
 */
export function isRenderableLogoUrl(url: string | null | undefined): url is string {
  if (typeof url !== "string" || url.length > 500) return false;
  return /^https?:\/\/[^/?#]+\/storage\/v1\/object\/public\/community-logos\//.test(url) || url.startsWith("https://");
}
