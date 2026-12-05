import { initials } from "../lib/community-display.ts";
import { isRenderableLogoUrl } from "../lib/community-logo-rules.ts";

/**
 * A person's photo, or their initials when there is none (D-F). Only URLs
 * from this deployment's profile-avatars bucket are rendered — the database
 * refuses anything else (app.set_my_avatar), and this check keeps a stray
 * value from ever loading a third-party image.
 */
export function isProfileAvatarUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https?:\/\/[^/?#]+\/storage\/v1\/object\/public\/profile-avatars\//.test(url);
}

export function Avatar({
  name,
  url,
  className = "h-9 w-9 text-xs",
}: {
  name: string;
  url?: string | null | undefined;
  className?: string;
}) {
  if (isProfileAvatarUrl(url)) {
    return (
      // A user-uploaded image on the storage host, not a bundled asset.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className={`${className} shrink-0 rounded-full object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`k-avatar ${className} ${avatarTint(name)} flex shrink-0 items-center justify-center rounded-full font-semibold`}
    >
      {initials(name)}
    </span>
  );
}

/*
 * Initials sit on one of six warm tints from the palette (brand guide 5.11),
 * picked by a stable hash of the name so a person keeps their colour. Each
 * pair is a tint background with its matching -text colour (all pass AA).
 */
const AVATAR_TINTS = [
  "bg-[var(--color-success-bg)] text-[var(--color-success-text)]",
  "bg-[var(--color-accent-bg)] text-[var(--color-accent-text)]",
  "bg-[var(--color-warning-bg)] text-[var(--color-warning-text)]",
  "bg-[var(--color-info-bg)] text-[var(--color-info-text)]",
  "bg-[var(--color-surface-sunken)] text-[var(--color-text)]",
  "bg-[var(--color-primary)] text-[var(--color-primary-fg)]",
] as const;

export function avatarTint(name: string): string {
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AVATAR_TINTS[h % AVATAR_TINTS.length]!;
}

/**
 * A community's picture (20261207100000), or its initials in a rounded
 * square, same tints, when it has none — the one fallback every surface uses.
 */
export function CommunityAvatar({
  name,
  url,
  className = "h-10 w-10 text-sm",
}: {
  name: string;
  url?: string | null | undefined;
  className?: string;
}) {
  if (isRenderableLogoUrl(url)) {
    return (
      // A community-uploaded image on the storage host, not a bundled asset.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt=""
        aria-hidden="true"
        referrerPolicy="no-referrer"
        className={`${className} shrink-0 rounded-[var(--radius-md)] bg-[var(--color-surface)] object-cover`}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`k-avatar ${className} ${avatarTint(name)} flex shrink-0 items-center justify-center rounded-[var(--radius-md)] font-bold`}
    >
      {initials(name)}
    </span>
  );
}
