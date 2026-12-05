"use client";

import { Banner, Button } from "@kolekto/ui";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { setCommunityPublicPageAction } from "./actions.ts";

/**
 * Owner-only switch for the public community page at /[slug] (D-J). The page
 * shows the community's picture, name, type, location, description,
 * verification status, contact email, phone and WhatsApp, and only the
 * collections set to "Listed publicly".
 *
 * 20261207100000: the contact details always show on a published page, so
 * there is no switch for them; publishing needs all three. Whether the caller
 * is the owner decides only that this is rendered; the database refuses
 * anyone else, and refuses to publish without the contacts.
 */
export function PublicPageControl({
  slug,
  communityId,
  published,
  missingContacts,
  verified,
}: {
  slug: string;
  communityId: string;
  published: boolean;
  /** Saved contact details still missing ("email", "phone", "WhatsApp number"). */
  missingContacts: string[];
  verified: boolean;
}) {
  const [isPublished, setPublished] = useState(published);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isPending, startTransition] = useTransition();
  const missing = missingContacts.length > 0;

  function save(nextPublished: boolean) {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await setCommunityPublicPageAction(slug, communityId, nextPublished);
      if (result.error) {
        setError(result.error);
        return;
      }
      setPublished(nextPublished);
      setSaved(true);
    });
  }

  return (
    <section
      aria-labelledby="public-page-heading"
      className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="public-page-heading" className="text-base font-semibold text-[var(--color-text)]">
            Public page
          </h2>
          <p className="mt-1 max-w-xl text-sm text-[var(--color-text-muted)]">
            A page anyone can open at <span className="font-mono text-[var(--color-text)]">/{slug}</span>, showing this
            community, its contact email, phone and WhatsApp number, and the collections you set to{" "}
            <strong>Listed publicly</strong>. Link-only collections stay off it. Members, officers, bank details and
            balances are never shown.
          </p>
        </div>
        {isPublished && (
          <Link
            href={`/${slug}`}
            target="_blank"
            className="inline-flex items-center gap-1 text-sm font-medium text-[var(--color-primary)] hover:underline"
          >
            View page <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        )}
      </div>

      {!verified && (
        <p className="text-xs text-[var(--color-text-muted)]">
          This community is not verified yet, so the page will say &quot;Not yet verified&quot;. Publishing does not change
          any limit or permission.
        </p>
      )}

      {missing && (
        <Banner tone={isPublished ? "warning" : "info"}>
          {isPublished
            ? `This page was published before contact details were required. Add the community's ${listOf(missingContacts)} in the profile above so visitors can reach you.`
            : `Add the community's ${listOf(missingContacts)} in the profile above, save, then publish.`}
        </Banner>
      )}

      {error && <Banner tone="danger">{error}</Banner>}
      {saved && !error && <p className="text-xs text-[var(--color-success)]">Saved.</p>}

      <div>
        <Button
          type="button"
          variant={isPublished ? "secondary" : "primary"}
          size="sm"
          disabled={isPending || (!isPublished && missing)}
          onClick={() => save(!isPublished)}
        >
          {isPublished ? "Unpublish page" : "Publish page"}
        </Button>
      </div>
    </section>
  );
}

function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
