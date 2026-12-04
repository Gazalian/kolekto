/**
 * Pure checks for a profile photo, shared by the server upload and its tests.
 *
 * The declared MIME type is what the browser claims; the first bytes are what
 * the file is. Both must agree on one of the three allowed formats.
 */

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * The browser shrinks a photo before sending it (lib/avatar-resize.ts), so a
 * phone camera photo is accepted as picked. This caps what it will try to
 * decode at all.
 */
export const AVATAR_SOURCE_MAX_BYTES = 20 * 1024 * 1024;
/** Longest side of the stored photo. Avatars render at 112 px at most; 512 covers 4× density. */
export const AVATAR_OUTPUT_SIZE = 512;
/**
 * The upload travels through a Server Action, whose request body Next.js caps
 * at 1 MB by default (next.config.ts sets no bodySizeLimit). A body over it is
 * refused before the action runs and the call throws. Stay well under it,
 * leaving room for the multipart envelope.
 */
export const AVATAR_UPLOAD_MAX_BYTES = 900 * 1024;

/** The centred square to cut from a width × height image, and the size to draw it at (never upscaled). */
export function avatarSquareCrop(
  width: number,
  height: number,
  maxOutput = AVATAR_OUTPUT_SIZE,
): { sx: number; sy: number; side: number; output: number } {
  const side = Math.min(width, height);
  return {
    sx: Math.round((width - side) / 2),
    sy: Math.round((height - side) / 2),
    side,
    output: Math.max(1, Math.min(side, maxOutput)),
  };
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, i) => bytes[offset + i] === value);
}

/** Returns the file extension when the declared type and the file's signature agree, otherwise null. */
export function avatarExtensionFor(declaredType: string, bytes: Uint8Array): "jpg" | "png" | "webp" | null {
  if (declaredType === "image/jpeg" && startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpg";
  if (declaredType === "image/png" && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
  if (
    declaredType === "image/webp" &&
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && // "RIFF"
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8) // "WEBP"
  ) {
    return "webp";
  }
  return null;
}
