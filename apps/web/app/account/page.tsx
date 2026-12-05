import { getMyIdentitySummary, listMyBankAccounts, type MyIdentitySummary, type SavedBankAccount } from "@kolekto/db";
import { Badge, Eyebrow } from "@kolekto/ui";
import { ArrowLeft, KeyRound, Landmark, ShieldCheck, UserRound } from "lucide-react";
import Link from "next/link";
import { AuthenticatedTopBar } from "../../components/AuthenticatedTopBar.tsx";
import { requireUser } from "../../lib/auth.ts";
import { requireCallerContext } from "../../lib/caller.ts";
import { formatShortDate, identityLevelView } from "../../lib/community-display.ts";
import { AvatarUploader } from "./AvatarUploader.tsx";
import { PasswordSection, ProfileSection } from "./AccountForm.tsx";
import { PayoutAccounts } from "./PayoutAccounts.tsx";
import { PersonalVerification } from "./PersonalVerification.tsx";
import { ProfileSections } from "./ProfileSections.tsx";

export const metadata = { title: "Your profile" };

/**
 * The personal profile: one per person, the same from every community. It
 * holds who you are, your personal verification and your payout bank
 * accounts — none of which belong to a community or a collection. A
 * withdrawal from a collection pays into an account saved here, while the
 * money always comes from that one collection.
 *
 * Layout: the same frame as /communities (max-w-6xl, 16 px gutters on a
 * phone, xl cards), so moving between the two pages nothing jumps. On a phone
 * the four sections are an accordion; from lg they are open cards beside an
 * "On this page" nav. `#payout-accounts` is linked from the money panel and
 * the verification page, and opens that section.
 */
export default async function AccountPage() {
  const user = await requireUser();
  const caller = await requireCallerContext();

  const [identity, accounts] = await Promise.all([
    getMyIdentitySummary(caller).catch((): MyIdentitySummary | null => null),
    listMyBankAccounts(caller).catch((): SavedBankAccount[] | null => null),
  ]);
  const level = identityLevelView(identity?.identityLevel ?? "none");
  const verifiedAccounts = accounts?.filter((a) => a.status === "verified").length ?? 0;
  // The same three steps PersonalVerification lists.
  const checksDone = [
    identity?.emailConfirmed === true,
    verifiedAccounts > 0,
    identity?.identityLevel === "identity_verified",
  ].filter(Boolean).length;

  const accountsSummary =
    accounts === null
      ? "Could not be checked right now"
      : accounts.length === 0
        ? "None yet — add one to withdraw"
        : `${accounts.length} saved · ${verifiedAccounts} verified`;

  const sections = [
    {
      id: "profile",
      title: "Personal information",
      icon: <UserRound />,
      tone: "success" as const,
      summary: [user.phone_e164, user.email].filter(Boolean).join(" · ") || "Name, phone and email",
      content: <ProfileSection user={user} />,
    },
    {
      id: "verification",
      title: "Personal verification",
      icon: <ShieldCheck />,
      tone: "success" as const,
      summary: `${level.label} · ${checksDone} of 3 checks done`,
      content: <PersonalVerification identity={identity} accounts={accounts} />,
    },
    {
      id: "payout-accounts",
      title: "Bank accounts",
      icon: <Landmark />,
      tone: "accent" as const,
      summary: accountsSummary,
      content: (
        <>
          <PayoutAccounts />
          <p className="mt-5 border-t border-[var(--color-border)] pt-4 text-xs leading-5 text-[var(--color-text-muted)]">
            These accounts are yours, not a community&apos;s. When you withdraw from a collection, the money comes only
            from that collection and is paid into the account you choose here.
          </p>
        </>
      ),
    },
    {
      id: "password",
      title: "Password",
      icon: <KeyRound />,
      tone: "info" as const,
      summary: "Change the password you sign in with",
      content: <PasswordSection />,
    },
  ];

  return (
    <>
      <AuthenticatedTopBar userName={user.full_name} email={user.email} avatarUrl={user.avatar_url} />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pb-16 pt-8 sm:gap-6 sm:px-6 sm:pt-12">
        <Link
          href="/communities"
          className="inline-flex items-center gap-1.5 self-start rounded-[var(--radius-sm)] text-[13px] font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Your communities
        </Link>

        {/* Hero: who you are, on the ink feature panel. */}
        {/* Not overflow-hidden: the photo menu opens below the photo and may
            reach past the card. Only the pattern layer is clipped, and z-10
            keeps the open menu above the cards that follow. */}
        <section
          aria-label="Your account"
          className="k-rise relative isolate z-10 rounded-[var(--radius-xl)] border border-[var(--color-ink-line)] bg-[var(--color-ink)] text-[var(--color-on-ink)] shadow-[var(--shadow-sm)]"
        >
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
            <div className="k-ink-pattern absolute -right-16 -top-16 h-56 w-56 rotate-6 rounded-[48px] opacity-50 sm:h-72 sm:w-72 sm:opacity-60" />
          </div>
          <div className="p-5 sm:p-8">
            <AvatarUploader name={user.full_name} avatarUrl={user.avatar_url}>
              <div className="sm:pt-2">
                <Eyebrow tone="ink" className="hidden sm:inline-flex">
                  Your profile
                </Eyebrow>
                <h1 className="line-clamp-2 break-words text-[22px] font-extrabold leading-[1.15] tracking-[-0.03em] sm:mt-2 sm:text-[36px] sm:leading-[1.1]">
                  {user.full_name}
                </h1>
                <p className="mt-1 truncate text-[13px] text-[var(--color-on-ink-muted)] sm:text-sm">{user.email ?? user.phone_e164}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-3">
                  <Badge tone={level.tone}>{level.label}</Badge>
                </div>
                <p className="mt-3 hidden max-w-md text-sm leading-5 text-[var(--color-on-ink-muted)] sm:block">
                  One profile, the same in every community you belong to.
                </p>
              </div>
            </AvatarUploader>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-[var(--color-ink-line)] rounded-b-[calc(var(--radius-xl)-1px)] border-t border-[var(--color-ink-line)] bg-[var(--color-ink-raised)]/60">
            <Fact label="Checks" value={`${checksDone} of 3`} />
            <Fact label="Accounts" value={accounts === null ? "—" : accounts.length === 0 ? "None yet" : `${verifiedAccounts} verified`} />
            <Fact label="Joined" value={formatShortDate(identity?.accountCreated ?? user.created_at)} />
          </dl>
        </section>

        {/* minmax(0,1fr): a long one-line summary must truncate, not widen the column past the phone screen. */}
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
          <aside className="hidden lg:block">
            <nav aria-label="Profile sections" className="sticky top-24 flex flex-col gap-1">
              <span className="mb-2 px-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-[var(--color-text-faint)]">
                On this page
              </span>
              {sections.map(({ id, title, icon }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  className="flex items-center gap-2.5 rounded-[var(--radius-md)] px-3 py-2 text-sm font-medium text-[var(--color-text-muted)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                >
                  <span aria-hidden="true" className="[&>svg]:h-4 [&>svg]:w-4">
                    {icon}
                  </span>
                  {title}
                </a>
              ))}
            </nav>
          </aside>

          <ProfileSections items={sections} />
        </div>
      </main>
    </>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-4 py-3 sm:gap-1 sm:px-6 sm:py-3.5">
      <dt className="truncate font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--color-on-ink-muted)] sm:text-[11px]">
        {label}
      </dt>
      <dd className="truncate text-sm font-bold text-[var(--color-on-ink)] sm:text-base">{value}</dd>
    </div>
  );
}
