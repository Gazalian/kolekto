"use client";

import { Banner, SpinnerGlyph } from "@kolekto/ui";
import { Camera, ImageUp, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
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
 *
 * The controls mirror the personal profile photo (app/account/AvatarUploader):
 * the picture itself is the button, with a camera badge; with a picture it
 * opens a small menu (Change picture / Remove picture, which asks once).
 * A failed upload leaves the saved picture exactly as it was.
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
  const isPending = busy !== null;

  // ── The picture menu (same pattern as the profile photo) ─────────────────
  const [menu, setMenu] = useState<"closed" | "menu" | "confirm">("closed");
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const closeMenu = useCallback((focusTrigger: boolean) => {
    setMenu("closed");
    if (focusTrigger) triggerRef.current?.focus();
  }, []);
  useEffect(() => {
    if (menu !== "closed") menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menu]);
  useEffect(() => {
    if (menu === "closed") return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) closeMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menu, closeMenu]);
  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  }
  function onTrigger() {
    setError(null);
    setSaved(null);
    if (!current) {
      inputRef.current?.click();
      return;
    }
    setMenu((m) => (m === "closed" ? "menu" : "closed"));
  }
  const item =
    "flex w-full items-center gap-3 rounded-[var(--radius-md)] px-2.5 py-2 text-left text-sm font-semibold text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:bg-[var(--color-surface-hover)] focus-visible:outline-none";

  const picture = preview ? (
    // A local blob: preview of the picture being uploaded.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={preview} alt="" aria-hidden="true" className={`${size} rounded-[var(--radius-md)] object-cover`} />
  ) : (
    <CommunityAvatar name={name} url={current} className={size} />
  );

  return (
    <section className="flex max-w-lg flex-col gap-3" aria-labelledby="community-picture-heading">
      <h2 id="community-picture-heading" className="text-sm font-semibold text-[var(--color-text)]">
        Community picture
      </h2>
      <div className="flex items-center gap-4 sm:gap-6">
        <div ref={wrapRef} className="relative shrink-0">
          {canEdit ? (
            <button
              ref={triggerRef}
              type="button"
              onClick={onTrigger}
              disabled={isPending}
              aria-label={current ? "Community picture options" : "Add a community picture"}
              aria-haspopup={current ? "menu" : undefined}
              aria-expanded={current ? menu !== "closed" : undefined}
              aria-controls={menu !== "closed" ? menuId : undefined}
              className="group relative block rounded-[var(--radius-md)] shadow-[var(--shadow-md)] ring-4 ring-[var(--color-surface)] transition-transform duration-[var(--duration-base)] ease-[var(--ease-out)] hover:scale-[1.03] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.98] disabled:cursor-wait disabled:hover:scale-100"
            >
              {picture}
              {isPending && (
                <span className="absolute inset-0 flex items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-ink)]/70">
                  <SpinnerGlyph className="h-6 w-6 text-[var(--color-primary)]" />
                </span>
              )}
              <span
                aria-hidden="true"
                className={`absolute -bottom-2 -right-2 flex h-8 w-8 items-center justify-center rounded-full shadow-[var(--shadow-sm)] ring-[3px] ring-[var(--color-surface)] transition-transform duration-[var(--duration-base)] group-hover:scale-110 ${
                  menu !== "closed" ? "bg-[var(--color-primary-strong)]" : "bg-[var(--color-primary)]"
                } text-[var(--color-primary-fg)]`}
              >
                <Camera className="h-4 w-4" />
              </span>
            </button>
          ) : (
            picture
          )}

          {menu !== "closed" && (
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label={menu === "confirm" ? "Remove the community picture?" : "Community picture"}
              onKeyDown={onMenuKeyDown}
              className="k-pop absolute left-0 top-full z-30 mt-3 w-64 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-1.5 text-[var(--color-text)] shadow-[var(--shadow-md)]"
            >
              {menu === "menu" ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className={item}
                    onClick={() => {
                      closeMenu(false);
                      inputRef.current?.click();
                    }}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
                      <ImageUp className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block">Change picture</span>
                      <span className="block text-xs font-normal text-[var(--color-text-muted)]">JPG, PNG or WebP</span>
                    </span>
                  </button>
                  <div role="none" className="mx-2.5 my-1 h-px bg-[var(--color-border)]" />
                  <button type="button" role="menuitem" className={item} onClick={() => setMenu("confirm")}>
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-danger-bg)] text-[var(--color-danger)]">
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <span className="text-[var(--color-danger)]">Remove picture</span>
                  </button>
                </>
              ) : (
                <div role="none" className="flex flex-col gap-2 p-2">
                  <p role="none" className="text-sm font-semibold">
                    Remove the community picture?
                  </p>
                  <p role="none" className="text-xs leading-4 text-[var(--color-text-muted)]">
                    Your community&rsquo;s initials will show instead. You can add a picture again at any time.
                  </p>
                  <div role="none" className="mt-1 flex gap-2">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => closeMenu(true)}
                      className="h-9 flex-1 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] text-sm font-semibold hover:bg-[var(--color-surface-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                    >
                      Keep it
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        closeMenu(true);
                        void remove();
                      }}
                      className="h-9 flex-1 rounded-[var(--radius-pill)] bg-[var(--color-danger)] text-sm font-semibold text-[var(--color-primary-fg)] hover:opacity-90 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        <p className="min-w-0 text-sm text-[var(--color-text-muted)]">
          Shown on your public page and on every collection. JPG, PNG or WebP; it is cropped to a square. Without one, your community&rsquo;s
          initials show.
          {canEdit && <span className="mt-1 block text-xs">Tap the picture to {current ? "change or remove it" : "add one"}.</span>}
        </p>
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
