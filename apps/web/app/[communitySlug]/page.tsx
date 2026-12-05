import { getPublicCommunity, listPublicCommunityCollections, type PublicCommunityCollection } from "@kolekto/db";
import { BadgeCheck, CalendarDays, Mail, MapPin, Phone, ShieldAlert } from "lucide-react";
import { Badge, Banner, buttonClasses, EmptyState, Eyebrow, Illustration, KolektoMark, SectionHeading } from "@kolekto/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { describeAmount, formatDate } from "../../lib/collection-display.ts";
import { communityTypeLabel, initials } from "../../lib/community-display.ts";
import { avatarTint } from "../../components/Avatar.tsx";

/**
 * The public community page (D-J), at /[communitySlug] beside the existing
 * collection pages at /[communitySlug]/[collectionSlug].
 *
 * Anonymous, like the collection page: no session, no table read. Everything
 * shown comes from app.get_public_community / _collections (20261122140000),
 * which return whitelisted fields of a PUBLISHED community and only the
 * collections its officers chose to list. Unpublished, personal, suspended or
 * unknown communities are all the same 404. No member, officer, verification
 * evidence, bank detail or money figure is ever on this page.
 */

type Params = { params: Promise<{ communitySlug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { communitySlug } = await params;
  const community = await getPublicCommunity(communitySlug);
  if (!community) return { title: "Not found" };
  const description = community.description ?? `${community.name} collects contributions on Kolekto.`;
  return {
    title: community.name,
    description,
    openGraph: {
      title: community.name,
      description,
      type: "website",
      ...(isHttpsImage(community.logo_url) ? { images: [{ url: community.logo_url }] } : {}),
    },
  };
}

function isHttpsImage(url: string | null): url is string {
  return typeof url === "string" && url.startsWith("https://");
}

export default async function PublicCommunityPage({ params }: Params) {
  const { communitySlug } = await params;
  const community = await getPublicCommunity(communitySlug);
  if (!community) notFound();
  const collections = await listPublicCommunityCollections(communitySlug);

  const verified = community.verification_status === "verified";
  const location = [community.location_city, community.location_state].filter(Boolean).join(", ");
  const open = collections.filter((c) => c.status !== "closed");
  const ended = collections.filter((c) => c.status === "closed");

  return (
    <div className="min-h-screen bg-[var(--color-bg)]">
      <header className="relative">
        {/* Brand Gather pattern on the ink, not a gradient (Brand Book: no gradients; D5). */}
        <div className="k-ink-pattern relative h-40 bg-[var(--color-ink)] sm:h-56" style={{ backgroundSize: "150px 150px" }}>
          <div className="mx-auto flex max-w-5xl items-center px-4 py-4 sm:px-6">
            <KolektoMark size={28} title="" />
          </div>
        </div>
        <div className="mx-auto -mt-20 w-full max-w-5xl px-4 sm:-mt-24 sm:px-6">
          <div className="k-rise relative rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-md)] sm:p-8">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
              {isHttpsImage(community.logo_url) ? (
                // A community-supplied logo on an external host.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={community.logo_url}
                  alt={`${community.name} logo`}
                  referrerPolicy="no-referrer"
                  className="-mt-14 h-24 w-24 shrink-0 rounded-[28px] bg-[var(--color-surface)] object-cover shadow-[var(--shadow-md)] ring-4 ring-[var(--color-surface)] sm:-mt-16 sm:h-28 sm:w-28"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`${avatarTint(community.name)} -mt-14 flex h-24 w-24 shrink-0 items-center justify-center rounded-[28px] text-3xl font-extrabold shadow-[var(--shadow-md)] ring-4 ring-[var(--color-surface)] sm:-mt-16 sm:h-28 sm:w-28`}
                >
                  {initials(community.name)}
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <Eyebrow>{communityTypeLabel(community.type)}</Eyebrow>
                <h1 className="text-[30px] font-extrabold leading-[1.05] tracking-[-0.04em] text-[var(--color-text)] sm:text-[42px]">
                  {community.name}
                </h1>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[var(--color-text-muted)]">
                  {verified ? (
                    <Badge tone="success" icon={<BadgeCheck aria-hidden="true" />}>
                      Verified by Kolekto
                    </Badge>
                  ) : (
                    <Badge tone="warning" icon={<ShieldAlert aria-hidden="true" />}>
                      Not yet verified
                    </Badge>
                  )}
                  {community.institution && <span>{community.institution}</span>}
                  {location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      {location}
                    </span>
                  )}
                </div>
                {community.description && (
                  <p className="max-w-2xl whitespace-pre-line text-[15px] leading-6 text-[var(--color-text)]">{community.description}</p>
                )}
                {(community.contact_email || community.contact_phone_e164) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {community.contact_email && (
                      <a href={`mailto:${community.contact_email}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                        <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                        {community.contact_email}
                      </a>
                    )}
                    {community.contact_phone_e164 && (
                      <a href={`tel:${community.contact_phone_e164}`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        {community.contact_phone_e164}
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-10 sm:px-6">
        {!verified && (
          <Banner tone="neutral">
            Kolekto has not yet verified who runs this community. Payments go to the collection you choose and are recorded
            against it, but check that you know the organisers before you pay.
          </Banner>
        )}

        <section aria-labelledby="open-heading" className="flex flex-col gap-4">
          <SectionHeading id="open-heading" title="Collections" count={open.length} />
          {open.length === 0 ? (
            <EmptyState
              illustration={<Illustration name="empty-collections" width={160} />}
              title="Nothing open right now"
              description={`${community.name} has no public collections open right now.`}
            />
          ) : (
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {open.map((collection) => (
                <CollectionCard key={collection.slug} communitySlug={community.slug} collection={collection} />
              ))}
            </ul>
          )}
        </section>

        {ended.length > 0 && (
          <section aria-labelledby="ended-heading" className="flex flex-col gap-4">
            <SectionHeading id="ended-heading" title="Ended" count={ended.length} />
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {ended.map((collection) => (
                <CollectionCard key={collection.slug} communitySlug={community.slug} collection={collection} />
              ))}
            </ul>
          </section>
        )}
      </main>

      <footer className="border-t border-[var(--color-border)] py-8 text-center text-sm text-[var(--color-text-muted)]">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-surface)] px-4 py-2 font-medium shadow-[var(--shadow-sm)] hover:text-[var(--color-text)]"
        >
          Recorded with
          <KolektoMark size={18} title="" />
          <span className="font-extrabold tracking-[-0.02em] text-[var(--color-primary-strong)]">Kolekto</span>
        </Link>
      </footer>
    </div>
  );
}

function CollectionCard({ communitySlug, collection }: { communitySlug: string; collection: PublicCommunityCollection }) {
  const state =
    collection.status === "active" ? null : collection.status === "paused" ? "Paused" : "Ended";
  const when = collection.event_starts_at ?? collection.deadline_at;
  return (
    <li>
      <Link
        href={`/${communitySlug}/${collection.slug}`}
        className="flex h-full flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] transition-colors hover:border-[var(--color-border-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      >
        {collection.cover_image_url ? (
          // A flyer from this deployment's collection-covers bucket.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={collection.cover_image_url} alt="" className="h-36 w-full object-cover" />
        ) : (
          <div className="k-pattern-cream h-20" aria-hidden="true" />
        )}
        <div className="flex flex-1 flex-col gap-1.5 p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold text-[var(--color-text)]">{collection.name}</h3>
            {state && (
              <span className="shrink-0 rounded-[var(--radius-sm)] bg-[var(--color-bg)] px-1.5 py-0.5 text-xs text-[var(--color-text-muted)]">
                {state}
              </span>
            )}
          </div>
          {collection.description && (
            <p className="line-clamp-2 text-sm text-[var(--color-text-muted)]">{collection.description}</p>
          )}
          <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 text-sm">
            <span className="font-medium text-[var(--color-text)]">
              {describeAmount({ ...collection, max_amount_kobo: null })}
            </span>
            {when && (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                {collection.event_starts_at ? formatDate(when) : `Until ${formatDate(when)}`}
              </span>
            )}
          </div>
        </div>
      </Link>
    </li>
  );
}
