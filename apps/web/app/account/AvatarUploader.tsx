"use client";

import { Banner, SpinnerGlyph } from "@kolekto/ui";
import { Camera, ImageUp, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { Avatar } from "../../components/Avatar.tsx";
import { AVATAR_ACCEPT, AVATAR_SOURCE_MAX_BYTES } from "../../lib/avatar-file.ts";
import { prepareAvatarFile } from "../../lib/avatar-resize.ts";
import { removeAvatarAction, uploadAvatarAction } from "./avatar-actions.ts";

/**
 * Profile photo picker. The browser chooses a file and shrinks it to a small
 * square (lib/avatar-resize.ts) so a full-size phone photo fits the Server
 * Action's 1 MB request limit; the server checks the bytes, names the object
 * and stores it. The checks here only give a quick, clear message.
 *
 * Every call to the server is wrapped: a failed request shows a message here
 * instead of throwing into the page's error boundary.
 */
export function AvatarUploader({
  name,
  avatarUrl,
  children,
}: {
  name: string;
  avatarUrl: string | null;
  /** Who the photo belongs to (name, email, badge), set beside the photo. */
  children?: ReactNode;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(avatarUrl);
  /** A local preview of the photo being saved, shown at once. */
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "remove" | null>(null);
  const [, startTransition] = useTransition();

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  async function choose(file: File | undefined) {
    setError(null);
    if (!file) return;
    if (!AVATAR_ACCEPT.split(",").includes(file.type)) {
      setError("Upload a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > AVATAR_SOURCE_MAX_BYTES) {
      setError("That image is larger than 20 MB. Try a smaller one.");
      return;
    }

    setBusy("upload");
    let prepared: File;
    try {
      prepared = await prepareAvatarFile(file);
    } catch {
      setBusy(null);
      setError("That photo could not be read. Try a different JPG, PNG or WebP image.");
      return;
    }
    setPreview(URL.createObjectURL(prepared));

    const formData = new FormData();
    formData.append("avatar", prepared);
    startTransition(async () => {
      try {
        const result = await uploadAvatarAction(formData);
        if (result.error) {
          setError(result.error);
          return;
        }
        setCurrent(result.url ?? null);
        router.refresh();
      } catch {
        setError("The photo could not be uploaded. Check your connection and try again.");
      } finally {
        setPreview(null);
        setBusy(null);
      }
    });
  }

  function remove() {
    setError(null);
    setBusy("remove");
    startTransition(async () => {
      try {
        const result = await removeAvatarAction();
        if (result.error) {
          setError(result.error);
          return;
        }
        setCurrent(null);
        router.refresh();
      } catch {
        setError("The photo could not be removed. Check your connection and try again.");
      } finally {
        setBusy(null);
      }
    });
  }

  const isPending = busy !== null;
  const size = "h-20 w-20 sm:h-28 sm:w-28";

  // ── The photo menu ─────────────────────────────────────────────────────
  // With a photo, the photo (and its camera badge) open a small menu: Change
  // or Remove, and Remove asks once before deleting. Without one there is
  // nothing to choose, so the same tap opens the file picker directly.
  const [menu, setMenu] = useState<"closed" | "menu" | "confirm">("closed");
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const closeMenu = useCallback((focusTrigger: boolean) => {
    setMenu("closed");
    if (focusTrigger) triggerRef.current?.focus();
  }, []);

  // Focus the first item whenever the menu opens or switches to the confirm step.
  useEffect(() => {
    if (menu !== "closed") menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [menu]);

  // A tap or click anywhere else closes it.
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
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key === "Tab") {
      closeMenu(false);
    }
  }

  function onTrigger() {
    setError(null);
    if (!current) {
      inputRef.current?.click();
      return;
    }
    setMenu((m) => (m === "closed" ? "menu" : "closed"));
  }

  const item =
    "flex w-full items-center gap-3 rounded-[var(--radius-md)] px-2.5 py-2 text-left text-sm font-semibold text-[var(--color-text)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-surface-hover)] focus-visible:bg-[var(--color-surface-hover)] focus-visible:outline-none";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 sm:items-start sm:gap-7">
      <div ref={wrapRef} className="relative shrink-0">
        <button
          ref={triggerRef}
          type="button"
          onClick={onTrigger}
          disabled={isPending}
          aria-label={current ? "Profile photo options" : "Add a profile photo"}
          aria-haspopup={current ? "menu" : undefined}
          aria-expanded={current ? menu !== "closed" : undefined}
          aria-controls={menu !== "closed" ? menuId : undefined}
          className="group relative block rounded-full shadow-[var(--shadow-md)] ring-4 ring-[var(--color-surface)] transition-transform duration-[var(--duration-base)] ease-[var(--ease-out)] hover:scale-[1.03] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.98] disabled:cursor-wait disabled:hover:scale-100"
        >
          {preview ? (
            // A local blob: preview of the photo being saved.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" aria-hidden="true" className={`${size} rounded-full object-cover`} />
          ) : (
            <Avatar name={name} url={current} className={`${size} text-2xl sm:text-3xl`} />
          )}
          {isPending && (
            <span className="absolute inset-0 flex items-center justify-center rounded-full bg-[var(--color-ink)]/70">
              <SpinnerGlyph className="h-6 w-6 text-[var(--color-primary)]" />
            </span>
          )}
          {/* The camera badge is part of the button: tapping it is tapping the photo. */}
          <span
            aria-hidden="true"
            className={`absolute -bottom-0.5 -right-0.5 flex h-8 w-8 items-center justify-center rounded-full shadow-[var(--shadow-sm)] ring-[3px] ring-[var(--color-ink)] transition-[background-color,transform] duration-[var(--duration-base)] ease-[var(--ease-out)] group-hover:scale-110 sm:bottom-0.5 sm:right-0.5 sm:h-9 sm:w-9 ${
              menu !== "closed"
                ? "bg-[var(--color-primary-strong)] text-[var(--color-primary-fg)]"
                : "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
            }`}
          >
            <Camera className="h-4 w-4" />
          </span>
        </button>

        {menu !== "closed" && (
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={menu === "confirm" ? "Remove your photo?" : "Profile photo"}
            onKeyDown={onMenuKeyDown}
            className="k-pop absolute left-0 top-full z-30 mt-3 w-60 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface-raised)] p-1.5 text-[var(--color-text)] shadow-[var(--shadow-md)]"
          >
            {/* The pointer, centred under the camera badge (badge centre: 66 px into the 80 px photo, 92 px into the 112 px one). */}
            <span
              aria-hidden="true"
              className="absolute -top-[7px] left-[60px] h-3 w-3 rotate-45 border-l border-t border-[var(--color-border)] bg-[var(--color-surface-raised)] sm:left-[86px]"
            />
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
                    <span className="block">Change photo</span>
                    <span className="block text-xs font-normal text-[var(--color-text-muted)]">JPG, PNG or WebP</span>
                  </span>
                </button>
                <div role="none" className="mx-2.5 my-1 h-px bg-[var(--color-border)]" />
                <button type="button" role="menuitem" className={item} onClick={() => setMenu("confirm")}>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-danger-bg)] text-[var(--color-danger)]">
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="text-[var(--color-danger)]">Remove photo</span>
                </button>
              </>
            ) : (
              <div role="none" className="flex flex-col gap-2 p-2">
                <p role="none" className="text-sm font-semibold">
                  Remove your photo?
                </p>
                <p role="none" className="text-xs leading-4 text-[var(--color-text-muted)]">
                  Your initials will show instead. You can add a photo again at any time.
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
                      remove();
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
      {children && <div className="min-w-0 flex-1">{children}</div>}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={AVATAR_ACCEPT}
        className="sr-only"
        aria-label="Profile photo"
        disabled={isPending}
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      <p role="status" aria-live="polite" className="sr-only">
        {busy === "upload" ? "Saving your photo…" : busy === "remove" ? "Removing your photo…" : ""}
      </p>
      {error && (
        <div className="w-full sm:max-w-sm">
          <Banner tone="danger">{error}</Banner>
        </div>
      )}
    </div>
  );
}
