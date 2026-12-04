import { avatarSquareCrop, AVATAR_UPLOAD_MAX_BYTES } from "./avatar-file.ts";

/**
 * BROWSER ONLY. Turns the photo a person picked into a small square image
 * before it is uploaded: centre-cropped, at most 512 px, WebP (JPEG where the
 * browser cannot encode WebP).
 *
 * Why: the upload goes through a Server Action, and Next.js refuses a request
 * body over 1 MB before the action runs. A phone photo is usually 2–8 MB.
 * This is a convenience, not a check: the server still verifies the type,
 * the bytes and the size of whatever arrives (lib/profile-avatar.ts).
 *
 * Decoding through an <img> applies the photo's EXIF orientation, so a
 * portrait phone photo is not stored sideways.
 */
export async function prepareAvatarFile(file: File): Promise<File> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.decoding = "async";
    image.src = url;
    await image.decode();

    const crop = avatarSquareCrop(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = crop.output;
    canvas.height = crop.output;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas unavailable");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";

    const draw = () => context.drawImage(image, crop.sx, crop.sy, crop.side, crop.side, 0, 0, crop.output, crop.output);

    draw();
    let blob = await toBlob(canvas, "image/webp", 0.86);
    if (!blob || blob.type !== "image/webp") {
      // No WebP encoder (older Safari): JPEG has no transparency, so paint a
      // white ground first instead of letting transparent pixels turn black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, crop.output, crop.output);
      draw();
      blob = await toBlob(canvas, "image/jpeg", 0.88);
    }
    if (!blob || blob.size > AVATAR_UPLOAD_MAX_BYTES) throw new Error("could not shrink the photo");

    const extension = blob.type === "image/webp" ? "webp" : "jpg";
    return new File([blob], `avatar.${extension}`, { type: blob.type });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}
