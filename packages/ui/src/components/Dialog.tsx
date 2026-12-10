"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { cn } from "../cn.ts";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Built on the native `<dialog>` element rather than a custom focus-trap: the
 * browser already gives it modal focus containment, Escape-to-close and
 * `::backdrop`, which is more reliable than a hand-rolled trap (section 21).
 */
export function Dialog({ open, onClose, title, description, children, className }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Per-instance ids: a page with several dialogs must not have them all named
  // by whichever title comes first in the document.
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    if (!open && node.open) node.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cn(
        // Phones: a bottom sheet (full width, rounded top). sm and up: centred dialog.
        "mx-0 mb-0 mt-auto w-full max-w-none rounded-t-[var(--radius-xl)] border border-[var(--color-border)]",
        "sm:m-auto sm:w-[calc(100vw-2rem)] sm:max-w-md sm:rounded-[var(--radius-xl)]",
        "max-h-[92dvh] overflow-y-auto bg-[var(--color-surface-raised)] p-0 text-[var(--color-text)] shadow-[var(--shadow-lg)]",
        "backdrop:bg-[rgb(11_26_21/0.45)]",
        className,
      )}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="flex items-start justify-between gap-4 border-b border-[var(--color-border)] px-5 py-4">
        <div>
          <h2 id={titleId} className="text-lg font-semibold leading-[26px]">
            {title}
          </h2>
          {description && (
            <p id={descriptionId} className="mt-0.5 text-sm text-[var(--color-text-muted)]">
              {description}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-mr-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-pill)] text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        >
          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}
