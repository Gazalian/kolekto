"use client";

import { ChevronLeft, ChevronRight, Maximize2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FramedImage } from "./FramedImage.tsx";

/**
 * A full-screen look at one image, or a set of them.
 *
 * The picture is `object-contain` inside the viewport, so it is always seen
 * whole at its own aspect ratio. Closes on Escape, on the close button and on
 * a tap outside the picture; arrows and swipes move through a set. It is a
 * portal on `document.body`, so it never sits inside a form or a card and
 * cannot interfere with the controls under it.
 */
export function ImageViewer({
  images,
  index,
  onIndexChange,
  onClose,
}: {
  images: readonly { src: string; alt: string }[];
  index: number;
  onIndexChange: (next: number) => void;
  onClose: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const touchX = useRef<number | null>(null);
  const count = images.length;
  const current = images[Math.min(Math.max(index, 0), count - 1)];

  const step = useCallback(
    (delta: number) => {
      if (count < 2) return;
      onIndexChange((index + delta + count) % count);
    },
    [count, index, onIndexChange],
  );

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, step]);

  if (!current) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={count > 1 ? `Image ${index + 1} of ${count}` : "Image"}
      className="fixed inset-0 z-[100] flex flex-col bg-black/90 text-white"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onTouchStart={(event) => {
        touchX.current = event.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(event) => {
        const start = touchX.current;
        const end = event.changedTouches[0]?.clientX;
        touchX.current = null;
        if (start === null || end === undefined) return;
        if (Math.abs(end - start) > 50) step(end < start ? 1 : -1);
      }}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <span className="font-mono text-xs uppercase tracking-[0.12em] text-white/70" aria-live="polite">
          {count > 1 ? `${index + 1} / ${count}` : ""}
        </span>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          aria-label="Close"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-6 sm:px-16"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={current.src}
          src={current.src}
          alt={current.alt}
          className="max-h-full max-w-full select-none object-contain shadow-2xl"
          draggable={false}
        />

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => step(-1)}
              className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:left-4"
              aria-label="Previous image"
            >
              <ChevronLeft className="h-6 w-6" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:right-4"
              aria-label="Next image"
            >
              <ChevronRight className="h-6 w-6" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** A framed image that opens the viewer when tapped. */
export function ZoomableImage({
  src,
  alt,
  className = "",
  rounded,
  backdrop,
  eager,
  label,
}: {
  src: string;
  alt: string;
  className?: string;
  rounded?: string;
  backdrop?: boolean;
  eager?: boolean;
  /** Accessible name of the button; defaults to "View larger image". */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`group/zoom relative block w-full cursor-zoom-in text-left focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${rounded ?? "rounded-[var(--radius-lg)]"}`}
        aria-label={label ?? (alt ? `View larger: ${alt}` : "View larger image")}
      >
        <FramedImage
          src={src}
          alt={alt}
          className={className}
          {...(rounded ? { rounded } : {})}
          {...(backdrop !== undefined ? { backdrop } : {})}
          {...(eager !== undefined ? { eager } : {})}
        />
        <ZoomHint />
      </button>
      {open && <ImageViewer images={[{ src, alt }]} index={0} onIndexChange={() => {}} onClose={() => setOpen(false)} />}
    </>
  );
}

function ZoomHint(): ReactNode {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white opacity-80 backdrop-blur transition-opacity group-hover/zoom:opacity-100"
    >
      <Maximize2 className="h-4 w-4" />
    </span>
  );
}

/**
 * A campaign gallery: one large picture, thumbnails underneath, every picture
 * whole. Tapping the large one opens the viewer on it.
 */
export function ImageGallery({
  images,
  title,
  heroClassName = "aspect-[4/3] w-full @2xl:aspect-[16/9]",
}: {
  images: readonly string[];
  /** Used for alt text: "Roof Appeal — image 2 of 4". */
  title: string;
  heroClassName?: string;
}) {
  const [active, setActive] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);
  const described = images.map((src, i) => ({
    src,
    alt: images.length > 1 ? `${title} — image ${i + 1} of ${images.length}` : title,
  }));
  const hero = described[active] ?? described[0];
  if (!hero) return null;

  return (
    <div className="flex flex-col gap-2.5">
      <button
        type="button"
        onClick={() => setViewing(active)}
        className="group/zoom relative block w-full cursor-zoom-in rounded-[var(--radius-xl)] shadow-[var(--shadow-md)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        aria-label={`View larger: ${hero.alt}`}
      >
        <FramedImage src={hero.src} alt={hero.alt} className={heroClassName} rounded="rounded-[var(--radius-xl)]" eager />
        <ZoomHint />
        {described.length > 1 && (
          <span className="pointer-events-none absolute left-3 top-3 rounded-[var(--radius-pill)] bg-black/55 px-2.5 py-1 font-mono text-[11px] font-medium text-white backdrop-blur">
            {active + 1} / {described.length}
          </span>
        )}
      </button>

      {described.length > 1 && (
        <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="More images">
          {described.map((image, i) => (
            <li key={image.src} className="shrink-0">
              <button
                type="button"
                onClick={() => setActive(i)}
                aria-label={`Show ${image.alt}`}
                aria-pressed={i === active}
                className={
                  i === active
                    ? "block rounded-[var(--radius-md)] ring-2 ring-[var(--color-primary)] ring-offset-2 ring-offset-[var(--color-bg)]"
                    : "block rounded-[var(--radius-md)] opacity-75 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                }
              >
                <FramedImage src={image.src} alt="" className="h-16 w-20 sm:h-20 sm:w-24" rounded="rounded-[var(--radius-md)]" backdrop={false} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {viewing !== null && (
        <ImageViewer images={described} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}
