import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { CommunityAvatar } from "./Avatar.tsx";
import { CommunityContactLinks } from "./CommunityContactLinks.tsx";

/**
 * Whose collection this is (20261207100000). Read live from the community
 * record on every render — nothing here is copied onto a collection.
 *
 * `publicPage` is present only when the community has PUBLISHED its public
 * page (app.get_public_community). Contact details and the link to the page
 * show only then: a community that has not published exposes neither.
 */
export interface CommunityAttributionData {
  slug: string;
  name: string;
  logoUrl: string | null;
  verified: boolean;
  publicPage: {
    email: string | null;
    phoneE164: string | null;
    whatsappE164: string | null;
  } | null;
}

/** The compact "Organised by" card beside a collection's form. */
export function CommunityAttribution({ community, linkPage = true }: { community: CommunityAttributionData; linkPage?: boolean }) {
  const page = community.publicPage;
  return (
    <section
      aria-label={`Organised by ${community.name}`}
      className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4"
    >
      <div className="flex items-center gap-3">
        <CommunityAvatar name={community.name} url={community.logoUrl} className="h-11 w-11 text-sm" />
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Organised by</p>
          <p className="truncate text-[15px] font-extrabold tracking-[-0.015em] text-[var(--color-text)]" title={community.name}>
            {community.name}
          </p>
        </div>
      </div>
      {page && (
        <CommunityContactLinks
          communityName={community.name}
          email={page.email}
          phoneE164={page.phoneE164}
          whatsappE164={page.whatsappE164}
        />
      )}
      {page && linkPage && (
        <Link
          href={`/${community.slug}`}
          className="inline-flex w-fit items-center gap-1 rounded-[var(--radius-pill)] text-sm font-semibold text-[var(--color-primary)] hover:underline focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
        >
          View {community.name}&rsquo;s page
          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}
