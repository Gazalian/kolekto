"use client";

import { Banner, Button } from "@kolekto/ui";
import { ImageUp, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { CommunityAvatar } from "../../../../components/Avatar.tsx";
import { AVATAR_SOURCE_MAX_BYTES } from "../../../../lib/avatar-file.ts";
import { prepareAvatarFile } from "../../../../lib/avatar-resize.ts";
import { COMMUNITY_LOGO_ACCEPT, COMMUNITY_LOGO_MAX_BYTES, communityLogoExtension } from "../../../../lib/community-logo-rules.ts";
import { putToSignedUrl } from "../../../../lib/direct-upload.ts";
import { prepareCommunityLogoUploadAction, removeCommunityLogoAction, saveCommunityLogoAction } from "./actions.ts";

/**
 * The community picture (20261207100000), uploaded straight to storage:
 *
 *   1. the browser shrinks the chosen image to a 512 px square (WebP/JPEG);
 *   2. the server checks the caller may edit this community's profile and
 *      signs a one-time upload URL for a path it chooses;
 *   3. the browser PUTs the bytes there, showing progress;
 *   4. the server confirms the object and saves it (app.set_community_logo).
 *
 * The image never passes through a Server Action. The checks here only give a
 * quick, clear message; the server, the bucket and the database decide.
 */
export function CommunityLogoUploader({
  slug,
  communityId,
  name,
  logoUrl,
  canEdit,
}: {
  slug: string;
  communityId: string;
  name: string;
  logoUrl: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState<string | null>(logoUrl);
  const [preview, setPreview] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  async function choose(file: File | undefined) {
    setError(null);
    setSaved(null);
    if (!file) return;
    if (!communityLogoExtension(file.type)) return setError("Upload a JPG, PNG or WebP image.");
    if (file.size === 0) return setError("That file is empty.");
    if (file.size > AVATAR_SOURCE_MAX_BYTES) return setError("That image is larger than 20 MB. Try a smaller one.");

    setBusy("upload");
    setProgress(0);
    try {
      let prepared: File;
      try {
        prepared = await prepareAvatarFile(file);
      } catch {
        return setError("That image could not be read. Try a different JPG, PNG or WebP image.");
      }
      if (prepared.size > COMMUNITY_LOGO_MAX_BYTES) return setError("That image is larger than 2 MB. Try a smaller one.");
      setPreview(URL.createObjectURL(prepared));

      const ticket = await prepareCommunityLogoUploadAction(communityId, { contentType: prepared.type, size: prepared.size });
      if (ticket.error || !ticket.signedUrl || !ticket.publicUrl) return setError(ticket.error ?? "The upload could not be started. Try again.");

      const put = await putToSignedUrl(ticket.signedUrl, prepared, setProgress);
      if (!put.ok) return setError(`The picture ${put.error}.`);

      const result = await saveCommunityLogoAction(slug, communityId, ticket.publicUrl);
      if (result.error) return setError(result.error);
      setCurrent(result.url ?? ticket.publicUrl);
      setSaved("Picture saved. It now shows on your public page and collections.");
      router.refresh();
    } catch {
      setError("The picture could not be uploaded. Check your connection and try again.");
    } finally {
      setPreview(null);
      setProgress(null);
      setBusy(null);
    }
  }

  async function remove() {
    setError(null);
    setSaved(null);
    setConfirmRemove(false);
    setBusy("remove");
    try {
      const result = await removeCommunityLogoAction(slug, communityId);
      if (result.error) return setError(result.error);
      setCurrent(null);
      setSaved("Picture removed. Your community's initials show instead.");
      router.refresh();
    } catch {
      setError("The picture could not be removed. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  const size = "h-20 w-20 text-2xl sm:h-24 sm:w-24";
  const pct = progress === null ? null : Math.round(progress * 100);

  return (
    <section className="flex max-w-lg flex-col gap-3" aria-labelledby="community-picture-heading">
      <h2 id="community-picture-heading" className="text-sm font-semibold text-[var(--color-text)]">
        Community picture
      </h2>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <div className="relative shrink-0">
          {preview ? (
            // A local blob: preview of the picture being uploaded.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" aria-hidden="true" className={`${size} rounded-[var(--radius-md)] object-cover`} />
          ) : (
            <CommunityAvatar name={name} url={current} className={size} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm text-[var(--color-text-muted)]">
            Shown on your public page and on every collection. JPG, PNG or WebP; it is cropped to a square. Without one, your community&rsquo;s
            initials show.
          </p>
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={busy === "upload"}
                loadingText="Uploading…"
                disabled={busy !== null}
                onClick={() => inputRef.current?.click()}
              >
                <ImageUp className="h-4 w-4" aria-hidden="true" />
                {current ? "Replace picture" : "Upload picture"}
              </Button>
              {current && !confirmRemove && (
                <Button size="sm" variant="danger-ghost" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
          )}
          {confirmRemove && (
            <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] p-3">
              <p className="text-sm text-[var(--color-text)]">Remove the community picture? Your initials will show instead.</p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirmRemove(false)}>
                  Keep it
                </Button>
                <Button size="sm" variant="danger" loading={busy === "remove"} onClick={() => void remove()}>
                  Remove picture
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {pct !== null && (
        <div className="flex items-center gap-3">
          <div
            role="progressbar"
            aria-label="Upload progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-2 flex-1 overflow-hidden rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)]"
          >
            <div className="h-full bg-[var(--color-primary)] transition-[width] duration-[var(--duration-fast)]" style={{ width: `${pct}%` }} />
          </div>
          <span className="w-10 text-right font-mono text-xs text-[var(--color-text-muted)]">{pct}%</span>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={COMMUNITY_LOGO_ACCEPT}
        className="sr-only"
        aria-label="Community picture"
        disabled={busy !== null || !canEdit}
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <p role="status" aria-live="polite" className="sr-only">
        {busy === "upload" ? `Uploading the picture${pct !== null ? `, ${pct} percent` : ""}` : busy === "remove" ? "Removing the picture" : ""}
      </p>
      {error && <Banner tone="danger">{error}</Banner>}
      {saved && <Banner tone="success">{saved}</Banner>}
    </section>
  );
}
