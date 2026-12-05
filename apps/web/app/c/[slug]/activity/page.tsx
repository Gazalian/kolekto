import type { AuditLog, Community } from "@kolekto/db";
import { Badge, EmptyState, Illustration, type MedallionTone, PageHeader, Timeline, TimelineItem } from "@kolekto/ui";
import { Activity, Building2, Landmark, Layers, ShieldCheck, UserRound, Wallet } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { formatDistanceToNow } from "../../../../lib/format.ts";
import { createClient } from "../../../../lib/supabase/server.ts";

export const metadata = { title: "Activity" };

/** An icon and tone for an audit action, from its first segment ("member.created" → member). Decorative only. */
function markFor(action: string): { icon: ReactNode; tone: MedallionTone } {
  const area = action.split(/[._:]/)[0]?.toLowerCase() ?? "";
  const cls = "h-4 w-4";
  if (area.startsWith("withdraw") || area.startsWith("payout")) return { icon: <Landmark className={cls} aria-hidden="true" />, tone: "accent" };
  if (area.startsWith("payment") || area.startsWith("contribution") || area.startsWith("ledger"))
    return { icon: <Wallet className={cls} aria-hidden="true" />, tone: "success" };
  if (area.startsWith("collection")) return { icon: <Layers className={cls} aria-hidden="true" />, tone: "brand" };
  if (area.startsWith("member") || area.startsWith("invite")) return { icon: <UserRound className={cls} aria-hidden="true" />, tone: "info" };
  if (area.startsWith("officer") || area.startsWith("role") || area.startsWith("permission"))
    return { icon: <ShieldCheck className={cls} aria-hidden="true" />, tone: "warning" };
  if (area.startsWith("community") || area.startsWith("verification"))
    return { icon: <Building2 className={cls} aria-hidden="true" />, tone: "neutral" };
  return { icon: <Activity className={cls} aria-hidden="true" />, tone: "neutral" };
}

export default async function ActivityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const supabase = await createClient();
  // Same reason as the community overview: a row the caller cannot see is not
  // a server-side error, and a vanished session mid-render must not crash.
  const { data: community } = await supabase.from("communities").select("*").eq("slug", slug).maybeSingle();
  if (!community) notFound();
  const c = community as Community;

  // audit_logs_select_officer (RLS) already requires audit.view — a viewer
  // without it simply gets zero rows back, not an error.
  const { data } = await supabase
    .from("audit_logs")
    .select("*")
    .eq("community_id", c.id)
    .order("created_at", { ascending: false })
    .limit(100);
  const logs = (data ?? []) as AuditLog[];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <PageHeader
        eyebrow="The record"
        title="Activity"
        description="Every change to this community, with a name and a time."
      />

      {logs.length === 0 ? (
        <EmptyState
          illustration={<Illustration name="empty-activity" width={200} />}
          title="No activity yet"
          description="Every change to this community will be recorded here, with a name and a time."
        />
      ) : (
        <div className="rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-[var(--shadow-sm)] sm:p-6">
          <Timeline>
            {logs.map((log, i) => {
              const mark = markFor(log.action);
              return (
                <TimelineItem
                  key={log.id}
                  icon={mark.icon}
                  tone={log.actor_type === "staff" ? "info" : mark.tone}
                  last={i === logs.length - 1}
                  time={<time dateTime={log.created_at}>{formatDistanceToNow(log.created_at)}</time>}
                  aside={
                    log.actor_type === "staff" ? (
                      <Badge tone="info">Kolekto staff</Badge>
                    ) : undefined
                  }
                >
                  <span className="font-bold">{log.actor_name_snapshot}</span>{" "}
                  <span className="rounded-[var(--radius-sm)] bg-[var(--color-surface-sunken)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--color-text)]">
                    {log.action}
                  </span>
                  {log.reason && <span className="mt-1 block text-[var(--color-text-muted)]">{log.reason}</span>}
                </TimelineItem>
              );
            })}
          </Timeline>
        </div>
      )}
    </div>
  );
}
