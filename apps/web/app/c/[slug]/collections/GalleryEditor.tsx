"use client";

import { Banner, Button } from "@kolekto/ui";
import { ArrowLeft, ArrowRight, ImagePlus, RotateCcw, Star, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FramedImage } from "../../../../components/FramedImage.tsx";
import { COLLECTION_IMAGE_ACCEPT, collectionImageProblem } from "../../../../lib/collection-image-rules.ts";
import { setCollectionGalleryAction } from "./actions.ts";
import { transportProblem, uploadCollectionImage } from "./upload-image.ts";

/**
 * A fundraiser's pictures (20261201100000): several, in order, the first one
 * the cover. Each change saves at once — upload, remove, reorder, "make
 * cover" — so what the host sees here is what the public page shows.
 *
 * ── HOW AN IMAGE GETS IN (session 87) ───────────────────────────────────────
 *
 * The bytes go straight from the browser to storage on a one-time signed URL
 * (./upload-image.ts); no server action ever carries them. That is the fix for
 * "Body exceeded 1 MB limit": a server action's request body is capped, and a
 * phone photograph is usually larger than the cap.
 *
 * Each file is its own row while it uploads, with its progress. A file that
 * fails stays on screen with the reason and a Retry. Files that uploaded are
 * then saved to the gallery in one call; if THAT fails, they stay here as
 * "uploaded, not saved" and "Save them again" retries the save without
 * uploading anything twice. The stored gallery is never changed by a failure,
 * and the screen goes back to what is stored.
 *
 * `app.set_collection_gallery` accepts only this collection's own uploads, the
 * server confirms each new one really finished, and deleting a dropped picture
 * from storage is decided on the server from what was stored before — never
 * from this list.
 */

const MAX_IMAGES = 10;

interface PendingImage {
  key: string;
  file: File;
  preview: string;
  /** 0–1 while uploading. */
  progress: number;
  status: "waiting" | "uploading" | "failed" | "uploaded";
  /** Set once uploaded: the object's public URL, not yet in the stored gallery. */
  url?: string | undefined;
  error?: string | undefined;
}

export function GalleryEditor({
  slug,
  collectionSlug,
  collectionId,
  initialUrls,
  disabled = false,
  ensureCollection,
  unavailableReason,
  onChanged,
  refreshAfterSave = true,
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
  /**
   * Re-render the page from the server after a save. Settings wants it (other
   * panels show the cover). The creation wizard does not: it holds its own
   * state, and a refresh there would only re-read what it already knows.
   */
  refreshAfterSave?: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [urls, setUrlsState] = useState<string[]>(initialUrls);
  const [pending, setPending] = useState<PendingImage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const busy = disabled || working || Boolean(unavailableReason);
  // The latest stored list, readable inside async work started earlier.
  const urlsRef = useRef(initialUrls);
  function setUrls(next: string[]): void {
    urlsRef.current = next;
    setUrlsState(next);
  }
  // The pending rows, written synchronously (`commit`) so async work that has
  // just updated a row reads that update straight back — state alone would
  // not show it until the next render.
  const pendingRef = useRef<PendingImage[]>([]);

  function commit(next: PendingImage[]): void {
    pendingRef.current = next;
    setPending(next);
  }

  async function target(): Promise<{ id: string; slug: string } | null> {
    if (collectionId && collectionSlug) return { id: collectionId, slug: collectionSlug };
    try {
      return (await ensureCollection?.()) ?? null;
    } catch {
      return null;
    }
  }

  function patch(key: string, change: Partial<PendingImage>): void {
    commit(pendingRef.current.map((entry) => (entry.key === key ? { ...entry, ...change } : entry)));
  }

  /** Saves `next` as the gallery. On failure the screen shows what is stored, and nothing stored changes. */
  async function save(row: { id: string; slug: string }, next: string[], previous: string[]): Promise<boolean> {
    let result: Awaited<ReturnType<typeof setCollectionGalleryAction>>;
    try {
      result = await setCollectionGalleryAction(slug, row.slug, row.id, next);
    } catch (cause) {
      result = { error: `That did not save: ${transportProblem(cause)}` };
    }
    if (result.error) {
      setUrls(previous);
      setError(result.error);
      return false;
    }
    setUrls(next);
    onChanged?.(next);
    if (refreshAfterSave) router.refresh();
    return true;
  }

  /** Uploads every waiting or failed row (in order, one at a time), then saves what uploaded. */
  async function run(rows: PendingImage[]): Promise<void> {
    setWorking(true);
    try {
      const row = await target();
      if (!row) {
        for (const entry of rows) patch(entry.key, { status: "failed", error: "not saved yet" });
        setError(unavailableReason ?? "The images could not be saved yet — check the title, then try again.");
        return;
      }

      // One at a time: a phone on a slow connection should not open ten uploads at once.
      for (const entry of rows) {
        if (entry.status === "uploaded") continue;
        patch(entry.key, { status: "uploading", progress: 0, error: undefined });
        const uploaded = await uploadCollectionImage(row.id, "gallery", entry.file, (progress) =>
          patch(entry.key, { progress }),
        );
        if ("url" in uploaded) patch(entry.key, { status: "uploaded", url: uploaded.url, progress: 1 });
        else patch(entry.key, { status: "failed", error: uploaded.error });
      }

      await saveUploaded(row);
    } finally {
      setWorking(false);
    }
  }

  /** Puts every uploaded-but-unsaved row into the stored gallery, in one save. */
  async function saveUploaded(row: { id: string; slug: string }): Promise<void> {
    const ready = pendingRef.current.filter((entry) => entry.status === "uploaded" && entry.url);
    if (ready.length === 0) return;
    const previous = urlsRef.current;
    const next = [...previous, ...ready.map((entry) => entry.url!)].slice(0, MAX_IMAGES);
    if (await save(row, next, previous)) {
      const saved = new Set(ready.map((entry) => entry.key));
      ready.forEach((entry) => URL.revokeObjectURL(entry.preview));
      commit(pendingRef.current.filter((entry) => !saved.has(entry.key)));
    }
  }

  function add(files: FileList | null): void {
    setError(null);
    if (!files || files.length === 0) return;
    const room = MAX_IMAGES - urls.length - pending.length;
    const problems: string[] = [];
    const accepted = Array.from(files).filter((file) => {
      const problem = collectionImageProblem(file);
      if (problem) problems.push(`${file.name}: ${problem}.`);
      return problem === null;
    });
    if (accepted.length > room) problems.push(`Only ${Math.max(0, room)} more image${room === 1 ? "" : "s"} can be added (10 at most).`);
    const chosen = accepted.slice(0, Math.max(0, room));
    if (problems.length > 0) setError(problems.join(" "));
    if (chosen.length === 0) return;

    const rows: PendingImage[] = chosen.map((file) => ({
      key: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      preview: URL.createObjectURL(file),
      progress: 0,
      status: "waiting",
    }));
    commit([...pendingRef.current, ...rows]);
    void run(rows);
  }

  function retry(): void {
    setError(null);
    const rows = pendingRef.current.filter((entry) => entry.status === "failed" || entry.status === "uploaded");
    if (rows.length > 0) void run(rows);
  }

  function dismiss(key: string): void {
    const entry = pendingRef.current.find((candidate) => candidate.key === key);
    if (entry) URL.revokeObjectURL(entry.preview);
    commit(pendingRef.current.filter((candidate) => candidate.key !== key));
  }

  function change(next: string[]): void {
    setError(null);
    const previous = urls;
    setUrls(next);
    setWorking(true);
    void (async () => {
      try {
        const row = await target();
        if (!row) {
          setUrls(previous);
          return;
        }
        await save(row, next, previous);
      } finally {
        setWorking(false);
      }
    })();
  }

  const move = (from: number, to: number): string[] => {
    const next = [...urls];
    const [picked] = next.splice(from, 1);
    next.splice(to, 0, picked!);
    return next;
  };

  const failedCount = pending.filter((entry) => entry.status === "failed").length;
  const unsavedCount = pending.filter((entry) => entry.status === "uploaded").length;

  return (
    <div className="flex flex-col gap-3">
      {error && <Banner tone="danger">{error}</Banner>}

      {urls.length === 0 && pending.length === 0 ? (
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
          {pending.map((entry) => (
            <li
              key={entry.key}
              className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-dashed border-[var(--color-border)] p-2"
              aria-busy={entry.status === "uploading" || entry.status === "waiting"}
            >
              <div className="relative">
                <FramedImage
                  src={entry.preview}
                  alt={entry.file.name}
                  className="aspect-square w-full opacity-60"
                  rounded="rounded-[var(--radius-md)]"
                />
                <span className="absolute inset-0 flex items-center justify-center px-2 text-center text-xs font-bold text-[var(--color-text)]">
                  {entry.status === "uploading"
                    ? `Uploading… ${Math.round(entry.progress * 100)}%`
                    : entry.status === "waiting"
                      ? "Waiting…"
                      : entry.status === "uploaded"
                        ? "Uploaded — not saved yet"
                        : "Not uploaded"}
                </span>
              </div>
              {entry.status === "uploading" && (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${entry.file.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(entry.progress * 100)}
                  className="h-1 overflow-hidden rounded-full bg-[var(--color-border)]"
                >
                  <div className="h-full bg-[var(--color-primary)]" style={{ width: `${Math.round(entry.progress * 100)}%` }} />
                </div>
              )}
              {entry.status === "failed" && (
                <div className="flex items-start justify-between gap-1">
                  <p className="text-xs text-[var(--color-danger)]">
                    {entry.file.name}: {entry.error ?? "could not be uploaded"}
                  </p>
                  <IconButton label={`Dismiss ${entry.file.name}`} disabled={working} onClick={() => dismiss(entry.key)}>
                    <X className="h-4 w-4" aria-hidden="true" />
                  </IconButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={COLLECTION_IMAGE_ACCEPT}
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
        {(urls.length > 0 || pending.length > 0) && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || urls.length + pending.length >= MAX_IMAGES}
            onClick={() => inputRef.current?.click()}
          >
            <ImagePlus className="h-4 w-4" aria-hidden="true" /> Add more photos
          </Button>
        )}
        {!working && (failedCount > 0 || unsavedCount > 0) && (
          <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={retry}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {failedCount > 0 ? "Retry" : "Save them again"}
          </Button>
        )}
        {unavailableReason && <span className="text-xs text-[var(--color-text-muted)]">{unavailableReason}</span>}
        {working && !unavailableReason && <span className="text-xs text-[var(--color-text-muted)]">Saving…</span>}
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
