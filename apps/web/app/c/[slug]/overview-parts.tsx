import type { CommunityActivityItem, CommunityCollectionFigures, CommunityOverview } from "@kolekto/db";
import {
  BalanceTile,
  Badge,
  buttonClasses,
  CollectionsIcon,
  Illustration,
  Medallion,
  MembersIcon,
  type MedallionTone,
  Money,
  ProgressBar,
  SectionHeading,
  Timeline,
  TimelineItem,
  VaultCard,
} from "@kolekto/ui";
import {
  ArrowRight,
  BadgeCheck,
  Banknote,
  Clock,
  Megaphone,
  Radio,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { STATUS_LABEL, STATUS_TONE, type CollectionStatus } from "../../../lib/collection-display.ts";
import { formatShortDate, naira, roleLabel, targetProgress } from "../../../lib/community-display.ts";
import { formatDistanceToNow } from "../../../lib/format.ts";

const panel = "rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-sm)]";

// ── Verification ────────────────────────────────────────────────────────────

/**
 * The community's verification, read from `communities.verification_status`
 * (never a frontend flag). Community verification is separate from any
 * officer's personal verification.
 */
export function VerificationCard({
  slug,
  status,
  verifiedAt,
  canSubmit,
}: {
  slug: string;
  status: string;
  verifiedAt: string | null;
  canSubmit: boolean;
}) {
  if (status === "verified") {
    return (
      <div className="k-rise inline-flex items-center gap-2 self-start rounded-[var(--radius-pill)] bg-[var(--color-success-bg)] py-1.5 pl-1.5 pr-4 text-sm text-[var(--color-success-text)]">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-primary)] text-[var(--color-primary-fg)]">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="font-semibold">Verified community</span>
        {verifiedAt && <span className="opacity-80"> · since {formatShortDate(verifiedAt)}</span>}
      </div>
    );
  }

  const copy: Record<string, { title: string; body: string; tone: "neutral" | "info" | "danger" | "warning"; badge: string }> = {
    pending: {
      title: "Verification in review",
      body: "Kolekto is reviewing this community's submission. You will be notified when it is decided.",
      tone: "info",
      badge: "In review",
    },
    rejected: {
      title: "Verification not approved",
      body: "The last submission was not approved. See what is needed before you try again.",
      tone: "danger",
      badge: "Not approved",
    },
    expired: {
      title: "Verification lapsed",
      body: "The officers who verified this community have left. A current owner needs to verify it again.",
      tone: "warning",
      badge: "Lapsed",
    },
  };
  const c = copy[status] ?? {
    title: "This community is not verified",
    body: "Unverified communities can withdraw up to ₦1,000,000 a day across all their collections. Verification lifts that limit and shows contributors a verified badge.",
    tone: "neutral" as const,
    badge: "Not verified",
  };
  const medallion: MedallionTone = c.tone === "danger" ? "danger" : c.tone === "info" ? "info" : "warning";
  const primary = canSubmit && status !== "pending";

  return (
    <div className={`${panel} k-rise relative flex flex-col gap-4 overflow-hidden p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between`}>
      <div className="flex items-start gap-3.5">
        <Medallion tone={medallion} size="lg">
          <ShieldAlert />
        </Medallion>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-[var(--color-text)]">
            {c.title} <Badge tone={c.tone}>{c.badge}</Badge>
          </p>
          <p className="mt-1 max-w-2xl text-sm leading-5 text-[var(--color-text-muted)]">{c.body}</p>
        </div>
      </div>
      <Link href={`/c/${slug}/verification`} className={buttonClasses({ variant: primary ? "primary" : "secondary", className: "shrink-0 self-start lg:self-auto" })}>
        {primary ? "Verify community" : "View details"}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

// ── Statistics ──────────────────────────────────────────────────────────────

/** Literal class strings (Tailwind must see them): ground blob, icon chip. */
const STAT_TONE = {
  mint: { blob: "bg-[var(--cat-dues-bg)]", chip: "bg-[var(--cat-dues-soft)] text-[var(--cat-dues-art)]" },
  lavender: { blob: "bg-[var(--cat-event-bg)]", chip: "bg-[var(--cat-event-soft)] text-[var(--cat-event-art)]" },
  honey: { blob: "bg-[var(--cat-contribution-bg)]", chip: "bg-[var(--cat-contribution-soft)] text-[var(--cat-contribution-art)]" },
  sky: { blob: "bg-[var(--cat-items-bg)]", chip: "bg-[var(--cat-items-soft)] text-[var(--cat-items-art)]" },
} as const;

function Stat({
  label,
  value,
  sub,
  href,
  icon,
  index,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  href?: string;
  icon: ReactNode;
  index: number;
  tone: keyof typeof STAT_TONE;
}) {
  const t = STAT_TONE[tone];
  const body = (
    <>
      <span aria-hidden="true" className={`absolute -bottom-10 -right-10 -z-10 h-28 w-28 rounded-full ${t.blob}`} />
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--color-text-muted)]">{label}</p>
        <span aria-hidden="true" className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] [&>svg]:h-4 [&>svg]:w-4 ${t.chip}`}>
          {icon}
        </span>
      </div>
      <p className="mt-3 text-[34px] font-extrabold leading-none tabular-nums tracking-[-0.04em] text-[var(--color-text)]">{value}</p>
      {sub && <p className="mt-2 text-xs leading-4 text-[var(--color-text-muted)]">{sub}</p>}
    </>
  );
  const cls = `${panel} k-rise relative isolate block overflow-hidden p-4`;
  const style = { "--k-i": index } as React.CSSProperties;
  return href ? (
    <Link
      href={href}
      style={style}
      className={`${cls} k-lift hover:border-[var(--color-border-strong)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]`}
    >
      {body}
    </Link>
  ) : (
    <div className={cls} style={style}>
      {body}
    </div>
  );
}

export function StatGrid({
  slug,
  overview: o,
  isPersonal,
  canSeeMembers,
}: {
  slug: string;
  overview: CommunityOverview;
  isPersonal: boolean;
  canSeeMembers: boolean;
}) {
  return (
    <section aria-label="Community at a glance" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {!isPersonal && (
        <Stat
          index={0}
          tone="mint"
          icon={<MembersIcon />}
          label="Members"
          value={o.membersCount.toLocaleString("en-NG")}
          sub={`${o.membersConfirmedCount} confirmed${o.membersWaitingCount > 0 ? ` · ${o.membersWaitingCount} waiting` : ""}`}
          {...(canSeeMembers ? { href: `/c/${slug}/members` } : {})}
        />
      )}
      {!isPersonal && (
        <Stat index={1} tone="lavender" icon={<ShieldCheck />} label="Officers" value={o.officerCount} sub="Currently serving" href={`/c/${slug}/settings`} />
      )}
      <Stat
        index={2}
        tone="honey"
        icon={<CollectionsIcon />}
        label="Collections"
        value={o.collectionCount}
        sub={o.draftCollectionCount > 0 ? `${o.draftCollectionCount} draft${o.draftCollectionCount === 1 ? "" : "s"}` : "All time"}
        href={`/c/${slug}/collections`}
      />
      <Stat
        index={3}
        tone="sky"
        icon={<Radio />}
        label="Live now"
        value={o.liveCollectionCount}
        sub={o.upcomingOrPausedCount > 0 ? `${o.upcomingOrPausedCount} scheduled or paused` : "Taking payments"}
        href={`/c/${slug}/collections?filter=active`}
      />
    </section>
  );
}

// ── Money ───────────────────────────────────────────────────────────────────

/**
 * Collection activity and the sum of collection balances. Collected is gross
 * (before fees); balances are net and come from the ledger. They are not
 * slices of one total, and they are not a community wallet.
 */
export function MoneyPanel({ overview: o }: { overview: CommunityOverview }) {
  if (!o.canViewTransactions && !o.canViewBalances) return null;

  const balances = o.canViewBalances ? (
    <>
      {/* Each kind of money on its own ground (available mint, settling honey,
          pending withdrawals sky, withdrawn lavender); the label names it. */}
      <div className="grid grid-cols-1 gap-2.5 p-2.5 min-[420px]:grid-cols-2 sm:gap-3 sm:p-3 xl:grid-cols-4">
        <BalanceTile kind="available" label="Available to withdraw" value={naira(o.availableKobo)} note="Settled money, withdrawn per collection" />
        <BalanceTile kind="settling" label="Settling" value={naira(o.pendingKobo)} note="Received, available once settled" />
        <BalanceTile kind="transit" label="Pending withdrawals" value={naira(o.withdrawingKobo)} note={`${o.openWithdrawalCount ?? 0} in progress`} />
        <BalanceTile
          kind="withdrawn"
          label="Withdrawn"
          value={naira(o.withdrawnKobo)}
          note={`${o.paidWithdrawalCount ?? 0} completed payout${o.paidWithdrawalCount === 1 ? "" : "s"}`}
        />
      </div>
      <div className="flex flex-col gap-1 border-t border-[var(--color-ink-line)] px-5 py-3 text-xs text-[var(--color-on-ink-muted)] lg:flex-row lg:items-center lg:justify-between">
        <p>
          <span className="font-semibold text-[var(--color-on-ink)]">{naira(o.balanceKobo)}</span> held across collections
          {o.onHoldKobo !== null && o.onHoldKobo !== "0" && <> · {naira(o.onHoldKobo)} on hold</>}
        </p>
        <p>Totals add up separate collections. Withdraw from a collection&apos;s own page.</p>
      </div>
    </>
  ) : null;

  return (
    <section aria-labelledby="money-heading" className="k-rise flex flex-col gap-3" style={{ "--k-i": 2 } as React.CSSProperties}>
      <SectionHeading
        id="money-heading"
        title="Money across collections"
        action={<span className="text-xs text-[var(--color-text-muted)]">Each collection keeps its own balance</span>}
      />
      <VaultCard
        label={o.canViewTransactions ? "Total collected" : "Held across collections"}
        value={<Money value={naira(o.canViewTransactions ? o.collectedKobo : o.balanceKobo)} size="hero" weight="extrabold" />}
        hint={
          o.canViewTransactions
            ? o.contributionCount === 0
              ? "No successful payments yet"
              : `${o.contributionCount} successful payment${o.contributionCount === 1 ? "" : "s"} · ${naira(o.collected30dKobo)} in the last 30 days${
                  o.lastContributionAt ? ` · last ${formatDistanceToNow(o.lastContributionAt)}` : ""
                }`
            : "The sum of every collection's own balance."
        }
        footer={balances}
      />
    </section>
  );
}

// ── Collections ─────────────────────────────────────────────────────────────

export function CollectionsPanel({
  slug,
  figures,
  canCreate,
}: {
  slug: string;
  figures: CommunityCollectionFigures[];
  canCreate: boolean;
}) {
  // Live and recently paid first (the database orders by latest payment).
  const shown = figures.filter((f) => f.status === "active" || f.status === "paused" || f.status === "scheduled").slice(0, 5);
  return (
    <section aria-labelledby="collections-heading" className="flex h-full flex-col gap-3">
      <SectionHeading
        id="collections-heading"
        title="Open collections"
        count={shown.length}
        action={
          <Link href={`/c/${slug}/collections`} className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--color-primary)] hover:underline">
            All collections <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        }
      />
      {shown.length === 0 ? (
        <div className={`${panel} flex flex-1 flex-col items-center justify-center gap-2 border-dashed px-4 py-10 text-center`}>
          <Illustration name="empty-collections" width={150} />
          <p className="text-[15px] font-bold text-[var(--color-text)]">No open collections</p>
          <p className="max-w-xs text-sm text-[var(--color-text-muted)]">
            {canCreate ? "Start one to begin collecting money." : "Collections this community opens will appear here."}
          </p>
          {canCreate && (
            <Link href={`/c/${slug}/collections/new`} className={buttonClasses({ size: "sm", className: "mt-2" })}>
              New collection
            </Link>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {shown.map((f, i) => {
            const progress = targetProgress(f.collectedKobo, f.targetAmountKobo);
            return (
              <li key={f.collectionId} className="k-rise" style={{ "--k-i": i } as React.CSSProperties}>
                <Link
                  href={`/c/${slug}/collections/${f.slug}`}
                  className={`${panel} k-lift flex flex-col gap-3 p-4 hover:border-[var(--color-border-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 truncate text-[15px] font-bold text-[var(--color-text)]">{f.name}</p>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      {f.openWithdrawalCount !== null && f.openWithdrawalCount > 0 && <Badge tone="warning">Withdrawal pending</Badge>}
                      <Badge tone={STATUS_TONE[f.status as CollectionStatus] ?? "neutral"}>
                        {STATUS_LABEL[f.status as CollectionStatus] ?? f.status}
                      </Badge>
                    </div>
                  </div>
                  {f.collectedKobo !== null && (
                    <div className="flex items-end justify-between gap-3">
                      <Money value={naira(f.collectedKobo)} size="lg" weight="extrabold" className="text-[var(--color-text)]" />
                      <span className="pb-1 text-xs text-[var(--color-text-muted)]">
                        {f.targetAmountKobo !== null && f.targetAmountKobo !== "0" && <>of {naira(f.targetAmountKobo)} · </>}
                        {f.contributionCount} payment{f.contributionCount === 1 ? "" : "s"}
                      </span>
                    </div>
                  )}
                  {progress && <ProgressBar value={progress.percent / 100} label={`${f.name}: ${progress.percent}% of target`} />}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ── Recent activity ─────────────────────────────────────────────────────────

function describe(item: CommunityActivityItem): { icon: ReactNode; tone: MedallionTone; text: ReactNode } {
  const col = item.collectionName ? <span className="font-semibold">{item.collectionName}</span> : null;
  const who = item.actorName ? <span className="font-semibold">{item.actorName}</span> : "Someone";
  switch (item.kind) {
    case "contribution":
      return {
        icon: <Banknote />,
        tone: "success",
        text: (
          <>
            {who} paid {naira(item.amountKobo)} to {col}
          </>
        ),
      };
    case "collection_published":
      return { icon: <Megaphone />, tone: "info", text: <>{col} was published</> };
    case "withdrawal_requested":
      return {
        icon: <Clock />,
        tone: "warning",
        text: (
          <>
            {who} requested a {naira(item.amountKobo)} withdrawal from {col}
          </>
        ),
      };
    case "withdrawal_paid":
      return {
        icon: <BadgeCheck />,
        tone: "success",
        text: (
          <>
            {naira(item.amountKobo)} from {col} was paid out
          </>
        ),
      };
    case "officer_appointed":
      return {
        icon: <UserCheck />,
        tone: "info",
        text: (
          <>
            {who} joined as {item.detail ? roleLabel(item.detail).toLowerCase() : "an officer"}
          </>
        ),
      };
    case "member_joined":
      return {
        icon: <UserPlus />,
        tone: "neutral",
        text: item.detail === "pending_approval" ? <>{who} asked to join</> : <>{who} joined through an invite link</>,
      };
  }
}

export function RecentActivity({
  slug,
  items,
  canViewAll,
}: {
  slug: string;
  items: CommunityActivityItem[];
  canViewAll: boolean;
}) {
  return (
    <section aria-labelledby="activity-heading" className="flex h-full flex-col gap-3">
      <SectionHeading
        id="activity-heading"
        title="Recent activity"
        action={
          canViewAll ? (
            <Link href={`/c/${slug}/activity`} className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--color-primary)] hover:underline">
              View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : undefined
        }
      />
      <div className={`${panel} flex-1 p-4 sm:p-5`}>
        {items.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 py-6 text-center">
            <Illustration name="empty-activity" width={130} />
            <p className="text-sm text-[var(--color-text-muted)]">Nothing has happened here yet.</p>
          </div>
        ) : (
          <Timeline>
            {items.map((item, index) => {
              const { icon, tone, text } = describe(item);
              return (
                <TimelineItem
                  key={`${item.kind}-${item.occurredAt}-${index}`}
                  icon={icon}
                  tone={tone}
                  last={index === items.length - 1}
                  time={<time dateTime={item.occurredAt}>{formatDistanceToNow(item.occurredAt)}</time>}
                >
                  {text}
                </TimelineItem>
              );
            })}
          </Timeline>
        )}
      </div>
    </section>
  );
}
