"use client";

import { Banner, Button } from "@kolekto/ui";
import { ImagePlus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { attachCoverAction, removeCoverAction } from "./actions.ts";
import { FramedImage } from "../../../../components/FramedImage.tsx";
import { COLLECTION_IMAGE_ACCEPT, collectionImageProblem } from "../../../../lib/collection-image-rules.ts";
import { transportProblem, uploadCollectionImage } from "./upload-image.ts";

/**
 * The flyer on a collection's public page (§33).
 *
 * The browser holds no storage credential. Session 87: it uploads the bytes
 * straight to storage on a one-time signed URL for a path the server chose
 * (./upload-image.ts) — never through a server action, whose 1 MB body limit
 * refused most photographs. The server then confirms the upload finished,
 * inside this collection's folder, before attaching it. The checks repeated
 * here are for a quick, clear message — the server's are the ones that decide.
 */

export function CoverUploader({
  slug,
  collectionSlug,
  collectionId,
  coverImageUrl,
  disabled = false,
  onChanged,
  ensureCollection,
  unavailableReason,
  noun = "flyer",
}: {
  slug: string;
  /** Absent while the creation wizard has not saved a draft yet — `ensureCollection` then creates one. */
  collectionSlug?: string | null | undefined;
  collectionId?: string | null | undefined;
  coverImageUrl: string | null;
  disabled?: boolean;
  /** Optional: told the new URL (or null, on remove) whenever it changes — for a caller with no server round trip of its own to learn from, like the creation wizard. */
  onChanged?: (url: string | null) => void;
  /**
   * The creation wizard's way of putting the image beside the name: an upload
   * has to be scoped to a real collection, so choosing a file before the
   * draft exists creates the draft first, then uploads against it.
   */
  ensureCollection?: () => Promise<{ id: string; slug: string } | null>;
  /** Why the image cannot be added yet — shown instead of an enabled button. */
  unavailableReason?: string | null | undefined;
  /** "flyer" for an event, "image" elsewhere. */
  noun?: string;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // What is on screen right now: the saved flyer, or the one being uploaded.
  // A local preview means the person sees their choice immediately instead of
  // waiting for a round trip to tell them it worked.
  const [preview, setPreview] = useState<string | null>(coverImageUrl);
  // 0–1 while the bytes are on their way to storage; null otherwise.
  const [progress, setProgress] = useState<number | null>(null);

  function choose(file: File | undefined): void {
    setError(null);
    if (!file) return;

    // The same words as before direct uploads (tests/e2e/collection-types.spec.ts pins them).
    const problem = collectionImageProblem(file);
    if (problem) {
      setError(
        file.size > 0 && problem.startsWith("larger than")
          ? "That image is larger than 5 MB. Try a smaller one."
          : problem.startsWith("use a")
            ? "Upload a JPG, PNG or WebP image."
            : `That image could not be used: ${problem}.`,
      );
      return;
    }

    const localUrl = URL.createObjectURL(file);
    setPreview(localUrl);
    setProgress(0);

    startTransition(async () => {
      // Never let a rejection escape the transition: it would leave the
      // control stuck, or reach the page's error boundary.
      const fail = (message: string): void => {
        // Put the screen back to what is actually stored, so a failed upload
        // never leaves a flyer showing that nobody else can see.
        URL.revokeObjectURL(localUrl);
        setPreview(coverImageUrl);
        setProgress(null);
        setError(message);
      };
      try {
        const target =
          collectionId && collectionSlug
            ? { id: collectionId, slug: collectionSlug }
            : ((await ensureCollection?.()) ?? null);
        if (!target) {
          fail(`The ${noun} could not be saved yet — check the name, then try again.`);
          return;
        }

        const uploaded = await uploadCollectionImage(target.id, "cover", file, setProgress);
        if ("error" in uploaded) {
          fail(`The ${noun} was not uploaded: ${uploaded.error}. Your previous ${noun} is unchanged.`);
          return;
        }
        const result = await attachCoverAction(slug, target.slug, target.id, uploaded.url);
        if (result.error || !result.url) {
          fail(result.error ?? "The image could not be uploaded.");
          return;
        }

        URL.revokeObjectURL(localUrl);
        setProgress(null);
        setPreview(result.url);
        onChanged?.(result.url);
        router.refresh();
      } catch (cause) {
        fail(`The ${noun} was not saved: ${transportProblem(cause)}`);
      }
    });
  }

  function remove(): void {
    if (!coverImageUrl || !collectionSlug || !collectionId) return;
    setError(null);
    startTransition(async () => {
      const result = await removeCoverAction(slug, collectionSlug, collectionId, coverImageUrl);
      if (result.error) {
        setError(result.error);
        return;
      }
      setPreview(null);
      onChanged?.(null);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <Banner tone="danger">{error}</Banner>}

      {preview ? (
        // The whole image, whatever its shape — as the public page shows it.
        <FramedImage
          src={preview}
          alt={`Collection ${noun}`}
          className="h-64 w-full border border-[var(--color-border)]"
          rounded="rounded-[var(--radius-md)]"
        />
      ) : (
        <div className="flex h-32 items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] text-sm text-[var(--color-text-muted)]">
          No {noun} yet
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={COLLECTION_IMAGE_ACCEPT}
        className="sr-only"
        aria-label={`Collection ${noun}`}
        disabled={disabled || isPending || Boolean(unavailableReason)}
        onChange={(event) => {
          choose(event.target.files?.[0]);
          // Clearing the input means picking the same file twice still fires.
          event.target.value = "";
        }}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={disabled || isPending || Boolean(unavailableReason)}
          onClick={() => inputRef.current?.click()}
        >
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          {coverImageUrl ? `Replace ${noun}` : `Upload ${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`}
        </Button>
        {unavailableReason && <span className="text-xs text-[var(--color-text-muted)]">{unavailableReason}</span>}
        {progress !== null && (
          <span className="text-xs text-[var(--color-text-muted)]" role="status">
            Uploading… {Math.round(progress * 100)}%
          </span>
        )}
        {coverImageUrl && (
          <Button type="button" variant="ghost" size="sm" disabled={disabled || isPending} onClick={remove}>
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove
          </Button>
        )}
      </div>

      <p className="text-xs text-[var(--color-text-muted)]">
        JPG, PNG or WebP, up to 5 MB. Shown at the top of the public page, so anyone with the link can see it.
      </p>
    </div>
  );
}
