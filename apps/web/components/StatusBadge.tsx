import { Badge } from "@kolekto/ui";
import { type StatusDomain, statusView, withdrawalView } from "../lib/status-display.ts";

/**
 * A status badge: icon + word, always (never colour alone). Labels, tones and
 * icons come from lib/status-display.ts so every screen agrees.
 *
 *   <StatusBadge domain="collection" value={collection.status} />
 *   <StatusBadge domain="obligation" value="unpaid" variant="dot" />
 */
export function StatusBadge({
  domain,
  value,
  variant = "pill",
  className,
}: {
  domain: StatusDomain;
  value: string | null | undefined;
  variant?: "pill" | "dot";
  className?: string;
}) {
  const view = statusView(domain, value);
  const Icon = view.icon;
  return (
    <Badge tone={view.tone} variant={variant} icon={<Icon aria-hidden="true" />} className={className}>
      {view.label}
    </Badge>
  );
}

/** A withdrawal's badge: the approval stage until the transfer is queued, then its status. */
export function WithdrawalBadge({ stage, status }: { stage: string | null | undefined; status: string }) {
  const view = withdrawalView(stage, status);
  const Icon = view.icon;
  return (
    <Badge tone={view.tone} icon={<Icon aria-hidden="true" />}>
      {view.label}
    </Badge>
  );
}
