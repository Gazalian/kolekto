import { listMyCommunities, type MyCommunity } from "@kolekto/db";
import { Badge, buttonClasses, CommunityBand, ErrorState, Illustration, PageHeader, SectionHeading } from "@kolekto/ui";
import { ArrowUpRight, Mail, Plus, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { AuthenticatedTopBar } from "../../components/AuthenticatedTopBar.tsx";
import { avatarTint } from "../../components/Avatar.tsx";
import { isRenderableLogoUrl } from "../../lib/community-logo-rules.ts";
import { requireUser } from "../../lib/auth.ts";
import { requireCallerContext } from "../../lib/caller.ts";
import {
  communityTypeLabel,
  verificationKey,
  initials,
  isManagingRole,
  roleLabel,
} from "../../lib/community-display.ts";
import { StatusBadge } from "../../components/StatusBadge.tsx";

export const metadata = { title: "Your communities" };

/**
 * The community home: where every signed-in session starts (middleware sends
 * a signed-in user here from the auth pages).
 *
 * One call, `app.my_communities()`, returns exactly the communities the
 * signed-in user holds an active officer term in — the database reads
 * `auth.uid()` itself; nothing from the browser chooses whose list this is.
 */
export default async function CommunitiesPage() {
  const user = await requireUser();
  const caller = await requireCallerContext();

  let communities: MyCommunity[] | null = null;
  try {
    communities = await listMyCommunities(caller);
  } catch {
    communities = null;
  }

  const personal = communities?.filter((c) => c.isPersonal) ?? [];
  const managed = communities?.filter((c) => !c.isPersonal && isManagingRole(c.role)) ?? [];
  const others = communities?.filter((c) => !c.isPersonal && !isManagingRole(c.role)) ?? [];
  const firstName = user.full_name.trim().split(/\s+/)[0] ?? "";

  return (
    <>
      <AuthenticatedTopBar userName={user.full_name} email={user.email} avatarUrl={user.avatar_url} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-10 px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
        <PageHeader
          eyebrow="Your communities"
          title={firstName ? `Welcome back, ${firstName}` : "Your communities"}
          description="Choose where you want to work."
          actions={
            <Link href="/communities/new" className={buttonClasses()}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New community
            </Link>
          }
        />

        {communities === null ? (
          <ErrorState description="Your communities could not be loaded. Refresh the page to try again." />
        ) : communities.length === 0 ? (
          <EmptyHome />
        ) : (
          <>
            {managed.length > 0 && (
              <Section title="Communities you manage" count={managed.length}>
                {managed.map((c, i) => (
                  <CommunityCard key={c.communityId} community={c} index={i} />
                ))}
              </Section>
            )}
            {others.length > 0 && (
              <Section title="Communities you help with" count={others.length}>
                {others.map((c, i) => (
                  <CommunityCard key={c.communityId} community={c} index={i} />
                ))}
              </Section>
            )}
            {personal.length > 0 && (
              <Section title="Your personal space">
                {personal.map((c, i) => (
                  <CommunityCard key={c.communityId} community={c} index={i} />
                ))}
              </Section>
            )}
            <JoinHint />
          </>
        )}
      </main>
    </>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4" aria-label={title}>
      <SectionHeading title={title} {...(count !== undefined ? { count } : {})} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

/**
 * A community as a membership card: a band of the Gather pattern (evergreen
 * where you manage, cream where you help or work alone), the community tile
 * sitting on its edge, then who you are there and what is live.
 */
/** A community as a card: its own coloured band (picked from the slug, so it never changes), the avatar, who you are there, and its collections. */
function CommunityCard({ community: c, index }: { community: MyCommunity; index: number }) {
  const name = c.isPersonal ? "My Workspace" : c.name;
  return (
    <Link
      href={`/c/${c.slug}`}
      style={{ "--k-i": index } as React.CSSProperties}
      className="k-rise k-lift group relative flex flex-col overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)] hover:border-[var(--color-border-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
    >
      <div aria-hidden="true" className="relative h-24 overflow-hidden">
        <CommunityBand
          seed={c.slug}
          className="transition-transform duration-[var(--duration-slow)] ease-[var(--ease-out)] group-hover:scale-[1.05]"
        />
        <span className="absolute right-3.5 top-3.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-sm)] transition-transform duration-[var(--duration-base)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
          <ArrowUpRight className="h-4 w-4" />
        </span>
      </div>
      <div className="relative -mt-8 flex flex-1 flex-col gap-3 px-5 pb-5">
        <CommunityAvatar name={name} logoUrl={c.logoUrl} />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-extrabold tracking-[-0.02em] text-[var(--color-text)]">{name}</p>
          <p className="truncate text-sm text-[var(--color-text-muted)]">
            {c.isPersonal ? "Collections you run on your own" : communityTypeLabel(c.type)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="neutral" icon={isManagingRole(c.role) ? <ShieldCheck aria-hidden="true" /> : <Users aria-hidden="true" />}>
            {c.title ? `${c.title} · ${roleLabel(c.role)}` : roleLabel(c.role)}
          </Badge>
          {!c.isPersonal && <StatusBadge domain="communityVerification" value={verificationKey(c.verificationStatus)} />}
          {c.status !== "active" && <StatusBadge domain="community" value={c.status} />}
        </div>
        {c.collectionCount !== null && (
          <div className="mt-auto border-t border-dashed border-[var(--color-border)] pt-3">
          <p className="inline-flex items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.1em] text-[var(--color-text-muted)]">
            {c.collectionCount === 0 ? (
              "No collections yet"
            ) : (
              <>
                {(c.liveCollectionCount ?? 0) > 0 && (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[var(--color-primary)] shadow-[0_0_0_3px_var(--color-success-bg)]" />
                )}
                {`${c.liveCollectionCount ?? 0} live · ${c.collectionCount} ${c.collectionCount === 1 ? "collection" : "collections"}`}
              </>
            )}
          </p>
          </div>
        )}
      </div>
    </Link>
  );
}

function CommunityAvatar({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const ring = "h-16 w-16 shrink-0 rounded-[20px] ring-4 ring-[var(--color-surface)] shadow-[var(--shadow-md)]";
  if (isRenderableLogoUrl(logoUrl)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a community picture (community-logos bucket, or a legacy https URL); next/image would need every host allow-listed
      <img src={logoUrl} alt="" referrerPolicy="no-referrer" className={`${ring} bg-[var(--color-surface)] object-cover`} />
    );
  }
  return (
    <span aria-hidden="true" className={`${ring} ${avatarTint(name)} flex items-center justify-center text-lg font-extrabold`}>
      {initials(name)}
    </span>
  );
}

function EmptyHome() {
  return (
    <div className="k-rise flex flex-col items-center gap-4 rounded-[var(--radius-xl)] border border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] px-6 py-14 text-center">
      <Illustration name="welcome-community" width={120} />
      <div className="space-y-1">
        <p className="text-lg font-extrabold tracking-[-0.02em] text-[var(--color-text)]">You are not part of a community yet</p>
        <p className="mx-auto max-w-md text-sm text-[var(--color-text-muted)]">
          Create a community to start collecting money from a group. If someone runs a community you help with, ask
          them to invite you as an officer — the invitation arrives by email.
        </p>
      </div>
      <Link href="/communities/new" className={buttonClasses()}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Create a community
      </Link>
    </div>
  );
}

function JoinHint() {
  return (
    <p className="flex items-start gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] p-4 text-sm text-[var(--color-text-muted)]">
      <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-primary)]" aria-hidden="true" />
      Looking for another community? Officers join by invitation: ask its owner to invite your email address, then open
      the link in that email.
    </p>
  );
}
