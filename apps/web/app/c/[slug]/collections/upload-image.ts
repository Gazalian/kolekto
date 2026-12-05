import { collectionImageProblem, type CollectionImageKind } from "../../../../lib/collection-image-rules.ts";
import { imageDimensionProblem, putToSignedUrl } from "../../../../lib/direct-upload.ts";
import { prepareCollectionImageUploadAction } from "./actions.ts";

/**
 * One image, straight from the browser to storage (session 87).
 *
 *   1. checks the file here, for a quick sentence (type, size, readable);
 *   2. asks the server for a one-time signed URL — the server checks the
 *      caller may edit this collection and chooses the object path;
 *   3. PUTs the bytes to that URL, reporting progress.
 *
 * Returns the public URL the object now has. It is NOT attached to anything
 * yet: the caller saves it (`setCollectionGalleryAction`, `attachCoverAction`),
 * and the server confirms the upload really finished before it does.
 *
 * Never throws: a failure is a sentence the editor can show beside the file.
 */
export async function uploadCollectionImage(
  collectionId: string,
  kind: CollectionImageKind,
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<{ url: string } | { error: string }> {
  const problem = collectionImageProblem(file) ?? (await imageDimensionProblem(file));
  if (problem) return { error: problem };

  let prepared: Awaited<ReturnType<typeof prepareCollectionImageUploadAction>>;
  try {
    prepared = await prepareCollectionImageUploadAction(collectionId, {
      kind,
      contentType: file.type,
      size: file.size,
    });
  } catch (cause) {
    return { error: transportProblem(cause) };
  }
  if (prepared.error || !prepared.signedUrl || !prepared.publicUrl) {
    return { error: prepared.error ?? "the upload could not be started — retry" };
  }

  const put = await putToSignedUrl(prepared.signedUrl, file, onProgress);
  if (!put.ok) return { error: put.error };
  return { url: prepared.publicUrl };
}

/** A server action that never answered properly: offline, signed out, or a server fault. */
export function transportProblem(cause: unknown): string {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "you are offline — reconnect and retry";
  if (cause instanceof Error && cause.message) return cause.message;
  return "Kolekto could not be reached — retry";
}
