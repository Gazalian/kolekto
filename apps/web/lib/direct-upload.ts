import { COLLECTION_IMAGE_MAX_DIMENSION } from "./collection-image-rules.ts";

/**
 * The browser's half of a direct-to-storage upload (session 87): PUT one file
 * to the one-time signed URL the server prepared. No credential is sent — the
 * URL's token is the whole authorisation, and it names one object.
 *
 * XMLHttpRequest rather than fetch because only XHR reports upload progress.
 * The body is the same multipart shape `@supabase/storage-js`'s
 * `uploadToSignedUrl` sends.
 */
export function putToSignedUrl(
  signedUrl: string,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", file);

    const request = new XMLHttpRequest();
    request.open("PUT", signedUrl);
    request.setRequestHeader("x-upsert", "false");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress?.(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress?.(1);
        resolve({ ok: true });
        return;
      }
      resolve({ ok: false, error: describeStorageRefusal(request.status, request.responseText) });
    };
    request.onerror = () => resolve({ ok: false, error: "the connection dropped — check it and retry" });
    request.ontimeout = () => resolve({ ok: false, error: "the upload took too long — retry" });
    request.timeout = 5 * 60 * 1000;
    request.send(body);
  });
}

function describeStorageRefusal(status: number, body: string): string {
  // Storage answers 400 with the real status inside the JSON body.
  if (status === 413 || body.includes('"413"')) return "larger than 5 MB — try a smaller one";
  if (status === 415 || body.includes('"415"') || body.includes("invalid_mime_type")) {
    return "use a JPG, PNG or WebP image";
  }
  return "could not be uploaded — retry";
}

/**
 * Whether the file really is an image the browser can draw, and not absurdly
 * large in pixels. A renamed PDF or a truncated download fails here with a
 * clear sentence instead of being stored and showing as a broken picture.
 * Browsers without `createImageBitmap` skip the check (storage still enforces
 * type and size).
 */
export async function imageDimensionProblem(file: File): Promise<string | null> {
  if (typeof createImageBitmap !== "function") return null;
  try {
    const bitmap = await createImageBitmap(file);
    const tooLarge = bitmap.width > COLLECTION_IMAGE_MAX_DIMENSION || bitmap.height > COLLECTION_IMAGE_MAX_DIMENSION;
    bitmap.close();
    return tooLarge ? `wider or taller than ${COLLECTION_IMAGE_MAX_DIMENSION.toLocaleString("en-NG")} pixels` : null;
  } catch {
    return "not a readable image";
  }
}
