/**
 * An uploaded image shown WHOLE inside a frame of the caller's size.
 *
 * Hosts upload portrait flyers, wide banners and square product shots, and
 * every one of them must be visible in full: never cropped, never stretched,
 * never spilling out of its box. The picture itself is `object-contain`; the
 * space its aspect ratio leaves inside the frame is filled by a blurred,
 * dimmed copy of the same picture, so a tall flyer in a wide frame reads as
 * intended rather than as a thumbnail floating in grey.
 *
 * The frame's size comes from `className` (an aspect ratio or a height plus a
 * width). No hooks, so it renders on the server and in client components.
 */
export function FramedImage({
  src,
  alt = "",
  className = "",
  rounded = "rounded-[var(--radius-lg)]",
  backdrop = true,
  eager = false,
}: {
  src: string;
  alt?: string;
  /** Sizes the frame: e.g. "aspect-[4/3] w-full", "h-64 w-full". */
  className?: string;
  rounded?: string;
  /** The blurred fill behind the picture. Off for tiny thumbnails. */
  backdrop?: boolean;
  /** Above-the-fold hero images load eagerly. */
  eager?: boolean;
}) {
  return (
    <span
      className={`relative isolate block overflow-hidden bg-[var(--color-surface-sunken)] ${rounded} ${className}`}
    >
      {backdrop && (
        // Decoration only: a blurred fill for the letterbox, hidden from assistive tech.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          aria-hidden="true"
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className="pointer-events-none absolute inset-0 -z-10 h-full w-full scale-125 object-cover opacity-40 blur-2xl saturate-150"
        />
      )}
      {/* An uploaded image on the storage host, not a bundled asset. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className="absolute inset-0 h-full w-full object-contain"
      />
    </span>
  );
}
