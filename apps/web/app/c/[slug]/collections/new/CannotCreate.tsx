import { Banner, buttonClasses } from "@kolekto/ui";
import Link from "next/link";

/**
 * Shown instead of the creation wizard to someone signed in, and in this
 * community, whose role does not include drafting collections.
 *
 * Session 87: both wizard pages used to `redirect()` such a person to the
 * collections list without a word, which looked exactly like the wizard
 * "throwing them back to the community page" — and the same redirect fired
 * when a permission read merely failed. Now a missing permission says so,
 * and a failed read is an error with a retry (lib/permissions.ts), never this.
 */
export function CannotCreate({ slug }: { slug: string }) {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <h1 className="text-[26px] font-extrabold leading-[1.15] tracking-[-0.03em] text-[var(--color-text)]">
        You can&apos;t create collections here
      </h1>
      <Banner tone="info">
        Your role in this community does not include creating or editing collections. Ask an owner or admin to give you
        that permission, or to create it for you.
      </Banner>
      <Link href={`/c/${slug}/collections`} className={buttonClasses({ variant: "secondary", className: "self-start" })}>
        Back to collections
      </Link>
    </div>
  );
}
