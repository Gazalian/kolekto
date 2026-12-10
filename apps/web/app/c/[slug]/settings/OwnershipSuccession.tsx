"use client";

import type { OwnershipSuccessorCandidate, PendingOwnershipSuccession } from "@kolekto/db";
import { Banner, Button, CheckboxField, Dialog } from "@kolekto/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { formatShortDate } from "../../../../lib/community-display.ts";
import { cancelOwnershipSuccessionAction, nominateOwnershipSuccessorAction, respondOwnershipSuccessionAction } from "./actions.ts";

/**
 * Ownership succession (20261212100000). The last owner chooses a successor
 * and confirms; the successor accepts or declines; until they accept nothing
 * changes. What this screen shows is presentation only — the database
 * decides who may nominate, who is eligible, and re-checks everything when
 * the successor accepts.
 */

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

export function SuccessionDialog({
  open,
  onClose,
  slug,
  communityId,
  communityName,
  candidates,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  communityId: string;
  communityName: string;
  candidates: OwnershipSuccessorCandidate[];
}) {
  const [isPending, startTransition] = useTransition();
  const [step, setStep] = useState<"choose" | "review">("choose");
  const [choice, setChoice] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = candidates.find((c) => c.userId === choice) ?? null;
  const close = () => {
    setStep("choose");
    setChoice("");
    setUnderstood(false);
    setError(null);
    onClose();
  };

  return (
    <Dialog open={open} onClose={close} title="Choose your successor">
      <div className="flex flex-col gap-4">
        {step === "choose" ? (
          <>
            <p className="text-sm text-[var(--color-text-muted)]">
              Before leaving this community, you must appoint another verified member to take over ownership. They will become responsible
              for managing the community and its administrative permissions.
            </p>
            {candidates.length === 0 ? (
              <Banner tone="warning">
                Nobody can take over yet. A successor must be a current official of {communityName} with a confirmed email, and cannot be the
                withdrawal second approver. Invite or onboard another verified official first; you remain the owner until then.
              </Banner>
            ) : (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold text-[var(--color-text)]">Eligible officials</legend>
                {candidates.map((c) => (
                  <label
                    key={c.userId}
                    className={
                      "flex cursor-pointer items-center gap-3 rounded-[var(--radius-md)] border px-3 py-2 " +
                      (choice === c.userId ? "border-[var(--color-primary)] bg-[var(--color-surface-sunken)]" : "border-[var(--color-border)]")
                    }
                  >
                    <input
                      type="radio"
                      name="successor"
                      value={c.userId}
                      checked={choice === c.userId}
                      onChange={() => setChoice(c.userId)}
                      className="h-4 w-4"
                    />
                    <span
                      aria-hidden="true"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-surface-sunken)] text-xs font-semibold text-[var(--color-text)]"
                    >
                      {initials(c.fullName)}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[var(--color-text)]">{c.fullName}</span>
                      <span className="block text-xs text-[var(--color-text-muted)]">
                        {c.office ?? "Official"} · since {new Date(c.officerSince).toLocaleDateString("en-NG", { dateStyle: "medium" })}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {error && <Banner tone="danger">{error}</Banner>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>
                Cancel
              </Button>
              <Button
                disabled={candidates.length === 0}
                onClick={() => {
                  if (!chosen) return setError("Choose a successor.");
                  setError(null);
                  setStep("review");
                }}
              >
                Continue
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-[var(--color-text)]">
              You are asking <strong>{chosen?.fullName}</strong> to take over <strong>{communityName}</strong>. Once they accept:
            </p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--color-text)]">
              <li>{chosen?.fullName} becomes the community&rsquo;s owner, with every owner responsibility and permission.</li>
              <li>You lose ownership and leave the community&rsquo;s officials.</li>
              <li>You will no longer be able to use any owner-only control unless you are given access again.</li>
            </ul>
            <p className="text-sm text-[var(--color-text-muted)]">
              Nothing changes until they accept. You remain the owner meanwhile, and you can withdraw the request.
            </p>
            <CheckboxField
              label={`I understand that I will hand ownership of ${communityName} to ${chosen?.fullName ?? "them"}.`}
              checked={understood}
              onChange={(e) => setUnderstood(e.currentTarget.checked)}
            />
            {error && <Banner tone="danger">{error}</Banner>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setStep("choose")} disabled={isPending}>
                Back
              </Button>
              <Button
                variant="danger"
                loading={isPending}
                disabled={!understood}
                onClick={() => {
                  if (!chosen) return setStep("choose");
                  setError(null);
                  startTransition(async () => {
                    const result = await nominateOwnershipSuccessorAction(slug, communityId, chosen.userId);
                    if (result.error) return setError(result.error);
                    close();
                  });
                }}
              >
                Send hand-over request
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The pending hand-over, as the successor or an owner sees it. */
export function SuccessionBanner({
  slug,
  communityName,
  succession,
}: {
  slug: string;
  communityName: string;
  succession: PendingOwnershipSuccession;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (succession.viewerIsSuccessor) {
    return (
      <Banner tone="info">
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <strong>{succession.outgoingName}</strong> has asked you to take over as owner of <strong>{communityName}</strong>.
            {" "}Answer by {formatShortDate(succession.expiresAt)}; the request expires after that.
          </p>
          {confirming ? (
            <>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                <li>You become the community&rsquo;s owner, responsible for managing it and its administrative permissions.</li>
                <li>Your current office and access here are replaced by full owner control.</li>
                <li>{succession.outgoingName} leaves the community&rsquo;s officials and loses every owner power.</li>
              </ul>
              <CheckboxField
                label={`I accept ownership of ${communityName}.`}
                checked={understood}
                onChange={(e) => setUnderstood(e.currentTarget.checked)}
              />
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirming(false)} disabled={isPending}>
                  Back
                </Button>
                <Button
                  size="sm"
                  loading={isPending}
                  disabled={!understood}
                  onClick={() =>
                    startTransition(async () => {
                      const result = await respondOwnershipSuccessionAction(slug, succession.successionId, true);
                      if (result.error) return setError(result.error);
                      router.refresh();
                    })
                  }
                >
                  Accept ownership
                </Button>
              </div>
            </>
          ) : (
            <div className="flex gap-2">
              <Button size="sm" onClick={() => setConfirming(true)}>
                Review and accept
              </Button>
              <Button
                size="sm"
                variant="secondary"
                loading={isPending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await respondOwnershipSuccessionAction(slug, succession.successionId, false);
                    if (result.error) return setError(result.error);
                    router.refresh();
                  })
                }
              >
                Decline
              </Button>
            </div>
          )}
          {error && <p className="text-sm font-medium text-[var(--color-danger)]">{error}</p>}
        </div>
      </Banner>
    );
  }

  return (
    <Banner tone="warning">
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          Ownership hand-over to <strong>{succession.successorName}</strong> is waiting for them to accept. Until they do,{" "}
          {succession.outgoingName} remains the owner. The request expires on {formatShortDate(succession.expiresAt)}.
        </p>
        {succession.viewerCanCancel && (
          <Button
            size="sm"
            variant="secondary"
            className="w-fit"
            loading={isPending}
            onClick={() =>
              startTransition(async () => {
                const result = await cancelOwnershipSuccessionAction(slug, succession.successionId);
                if (result.error) return setError(result.error);
                router.refresh();
              })
            }
          >
            Withdraw request
          </Button>
        )}
        {error && <p className="text-sm font-medium text-[var(--color-danger)]">{error}</p>}
      </div>
    </Banner>
  );
}
