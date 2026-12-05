"use client";

import { Banner, Button } from "@kolekto/ui";
import { ArrowLeft, ArrowRight, ImagePlus, Star, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { FramedImage } from "../../../../components/FramedImage.tsx";
import { setCollectionGalleryAction, uploadGalleryImageAction } from "./actions.ts";

/**
 * A fundraiser's pictures (20261201100000): several, in order, the first one
 * the cover. Each change saves at once — upload, remove, reorder, "make
 * cover" — so what the host sees here is what the public page shows.
 *
 * The browser only picks files and an order. Uploads go through a server
 * action with the service role; `app.set_collection_gallery` accepts only this
 * collection's own uploads; deleting a dropped picture from storage is decided
 * on the server from what was stored before, never from this list.
 */

const ACCEPT = "image/jpeg,image/png,image/webp";
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_IMAGES = 10;

export function GalleryEditor({
  slug,
  collectionSlug,
  collectionId,
  initialUrls,
  disabled = false,
  ensureCollection,
  unavailableReason,
  onChanged,
}: {
  slug: string;
  collectionSlug?: string | null | undefined;
  collectionId?: string | null | undefined;
  /** The stored gallery, or the cover alone when no gallery has been saved yet. */
  initialUrls: string[];
  disabled?: boolean;
  /** The creation wizard: choosing a picture before the draft exists creates it first. */
  ensureCollection?: () => Promise<{ id: string; slug: string } | null>;
  unavailableReason?: string | null | undefined;
  /** Told the new list (its first entry is the cover) after every successful save. */
  onChanged?: (urls: string[]) => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [urls, setUrls] = useState<string[]>(initialUrls);
  const [uploading, setUploading] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const busy = disabled || isPending || Boolean(unavailableReason);

  async function target(): Promise<{ id: string; slug: string } | null> {
    if (collectionId && collectionSlug) return { id: collectionId, slug: collectionSlug };
    return (await ensureCollection?.()) ?? null;
  }

  /** Saves `next` as the gallery; on failure the screen goes back to what is stored. */
  async function save(row: { id: string; slug: string }, next: string[], previous: string[]): Promise<boolean> {
    const result = await setCollectionGalleryAction(slug, row.slug, row.id, next);
    if (result.error) {
      setUrls(previous);
      setError(result.error);
      return false;
    }
    setUrls(next);
    onChanged?.(next);
    router.refresh();
    return true;
  }

  function add(files: FileList | null): void {
    setError(null);
    if (!files || files.length === 0) return;
    const room = MAX_IMAGES - urls.length;
    const chosen = Array.from(files);
    const problems: string[] = [];
    const accepted = chosen.filter((file) => {
      if (!ALLOWED_TYPES.includes(file.type)) {
        problems.push(`${file.name}: use a JPG, PNG or WebP image.`);
        return false;
      }
      if (file.size > MAX_BYTES) {
        problems.push(`${file.name}: larger than 5 MB.`);
        return false;
      }
      return true;
    });
    if (accepted.length > room) problems.push(`Only ${room} more image${room === 1 ? "" : "s"} can be added (10 at most).`);
    const toUpload = accepted.slice(0, Math.max(0, room));
    if (problems.length > 0) setError(problems.join(" "));
    if (toUpload.length === 0) return;

    const previews = toUpload.map((file) => URL.createObjectURL(file));
    setUploading(previews);

    startTransition(async () => {
      const row = await target();
      if (!row) {
        previews.forEach((url) => URL.revokeObjectURL(url));
        setUploading([]);
        setError(unavailableReason ?? "The images could not be saved yet — check the title, then try again.");
        return;
      }
      const uploaded: string[] = [];
      const failures: string[] = [];
      // One at a time: a phone on a slow connection should not open ten uploads at once.
      for (const file of toUpload) {
        const formData = new FormData();
        formData.append("image", file);
        const result = await uploadGalleryImageAction(row.id, formData);
        if (result.url) uploaded.push(result.url);
        else failures.push(`${file.name}: ${result.error ?? "could not be uploaded"}.`);
      }
      previews.forEach((url) => URL.revokeObjectURL(url));
      setUploading([]);
      if (uploaded.length > 0) await save(row, [...urls, ...uploaded], urls);
      if (failures.length > 0) setError(failures.join(" "));
    });
  }

  function change(next: string[]): void {
    setError(null);
    const previous = urls;
    setUrls(next);
    startTransition(async () => {
      const row = await target();
      if (!row) {
        setUrls(previous);
        return;
      }
      await save(row, next, previous);
    });
  }

  const move = (from: number, to: number): string[] => {
    const next = [...urls];
    const [picked] = next.splice(from, 1);
    next.splice(to, 0, picked!);
    return next;
  };

  return (
    <div className="flex flex-col gap-3">
      {error && <Banner tone="danger">{error}</Banner>}

      {urls.length === 0 && uploading.length === 0 ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          className="flex aspect-[16/9] w-full flex-col items-center justify-center gap-2 rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface-sunken)] text-sm font-semibold text-[var(--color-text-muted)] transition-colors hover:border-[var(--color-primary)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ImagePlus className="h-7 w-7" aria-hidden="true" />
          Add photos
          <span className="text-xs font-normal">Up to 10. The first one is the cover.</span>
        </button>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Campaign images">
          {urls.map((url, index) => (
            <li
              key={url}
              className={
                index === 0
                  ? "col-span-2 flex flex-col gap-2 rounded-[var(--radius-lg)] border-2 border-[var(--color-primary)] p-2 sm:col-span-3"
                  : "flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--color-border)] p-2"
              }
            >
              <div className="relative">
                <FramedImage
                  src={url}
                  alt={index === 0 ? "Cover image" : `Image ${index + 1}`}
                  className={index === 0 ? "aspect-[16/9] w-full" : "aspect-square w-full"}
                  rounded="rounded-[var(--radius-md)]"
                />
                {index === 0 && (
                  <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-[var(--radius-pill)] bg-[var(--color-primary)] px-2 py-0.5 text-xs font-bold text-[var(--color-primary-fg)]">
                    <Star className="h-3 w-3" aria-hidden="true" /> Cover
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex gap-1">
                  <IconButton label="Move earlier" disabled={busy || index === 0} onClick={() => change(move(index, index - 1))}>
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label="Move later"
                    disabled={busy || index === urls.length - 1}
                    onClick={() => change(move(index, index + 1))}
                  >
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
                <div className="flex gap-1">
                  {index !== 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => change(move(index, 0))}
                      className="inline-flex h-9 items-center gap-1 rounded-[var(--radius-md)] px-2 text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50"
                    >
                      <Star className="h-3.5 w-3.5" aria-hidden="true" /> Make cover
                    </button>
                  )}
                  <IconButton
                    label={index === 0 ? "Remove cover image" : `Remove image ${index + 1}`}
                    disabled={busy}
                    onClick={() => change(urls.filter((_, i) => i !== index))}
                    danger
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            </li>
          ))}
          {uploading.map((preview) => (
            <li key={preview} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] p-2" aria-busy="true">
              <div className="relative">
                <FramedImage src={preview} alt="Uploading" className="aspect-square w-full opacity-60" rounded="rounded-[var(--radius-md)]" />
                <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-[var(--color-text)]">
                  Uploading…
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        multiple
        className="sr-only"
        aria-label="Campaign images"
        disabled={busy}
        onChange={(event) => {
          add(event.target.files);
          event.target.value = "";
        }}
      />

      <div className="flex flex-wrap items-center gap-2">
        {(urls.length > 0 || uploading.length > 0) && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || urls.length + uploading.length >= MAX_IMAGES}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" /> Add more photos
          </Button>
        )}
        {unavailableReason && <span className="text-xs text-[var(--color-text-muted)]">{unavailableReason}</span>}
        {isPending && !unavailableReason && <span className="text-xs text-[var(--color-text-muted)]">Saving…</span>}
      </div>

      <p className="text-xs text-[var(--color-text-muted)]">
        JPG, PNG or WebP, up to 5 MB each, 10 at most. Every picture is shown whole — nothing is cropped. Anyone with the
        link can see them.
      </p>
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  danger = false,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-40 ${danger ? "hover:text-[var(--color-danger)]" : "hover:text-[var(--color-text)]"}`}
    >
      {children}
    </button>
  );
}
