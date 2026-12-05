"use client";

import { buttonClasses, Illustration, type IllustrationName, KolektoMark, SpinnerGlyph } from "@kolekto/ui";
import { Lock } from "lucide-react";
import { useEffect, useState } from "react";

import type { ConfirmPaymentResult } from "@kolekto/payments";

import type { FormattedReceipt } from "../../../../../lib/payments/receipt-format.ts";
import { ReceiptView } from "../ReceiptView.tsx";
import { receiptAction, verifyPaymentAction } from "./actions.ts";

type Status = "verifying" | "completed" | "pending" | "waiting" | "failed" | "abandoned" | "review" | "error";

const POLL_MS = 3_000;
const POLL_ATTEMPTS = 20;

interface View {
  status: Status;
  message: string;
}

function viewFor(result: ConfirmPaymentResult): View {
  switch (result.outcome) {
    case "completed":
      return { status: "completed", message: "Your payment is on the record. Your receipt is below." };
    case "needs_review":
      return {
        status: "review",
        // Session 80: needs_review is not "received" — it is neither confirmed
        // nor applied, and only Kolekto (not the organiser) can resolve it.
        message:
          "Your payment needs to be verified before it can be applied, so it is not confirmed yet. Please don't pay again. Kolekto is looking into it and will email you once it is resolved.",
      };
    case "pending":
      return {
        status: "pending",
        message:
          "We have not received your payment yet. If you are still paying, finish on the payment page and it will be confirmed automatically. A payment that is not completed within 30 minutes is marked as abandoned.",
      };
    case "failed":
      if (result.failureCode === "abandoned") {
        return {
          status: "abandoned",
          message:
            "This payment was not completed within the 30 minutes allowed, so we closed it. We have not received a payment for it. You can start a new payment.",
        };
      }
      return { status: "failed", message: "Your bank did not confirm this payment, so it was not applied. Try again." };
    case "not_found":
      return { status: "error", message: "This payment could not be found." };
    case "provider_unavailable":
      return { status: "pending", message: "We could not verify your payment right now. We are trying again." };
    case "error":
      return {
        status: "review",
        message: "We could not confirm your payment yet. If money left your account, it is safe and will be checked. We will email you.",
      };
  }
}

/*
 * Headings and messages follow the voice doc (brand guide 11): sentence case,
 * say what happened, then what to do. "You have not been charged" is never
 * claimed here because the outcome does not prove it.
 */
const HEADINGS: Record<Status, string> = {
  verifying: "Checking your payment",
  completed: "Received",
  pending: "Not received yet",
  waiting: "Not received yet",
  failed: "Payment did not go through",
  abandoned: "Payment timed out",
  review: "Being checked",
  error: "We could not find this payment",
};

const ILLUSTRATION: Record<Exclude<Status, "verifying">, IllustrationName> = {
  completed: "payment-received",
  pending: "payment-pending",
  waiting: "payment-pending",
  failed: "payment-failed",
  abandoned: "payment-timeout",
  review: "payment-review",
  error: "payment-failed",
};

function StatusMedallion({ status }: { status: Status }) {
  if (status === "verifying") {
    return (
      <div className="mx-auto flex h-[120px] w-[120px] items-center justify-center rounded-full bg-[var(--color-success-bg)] text-[var(--color-primary)]">
        <SpinnerGlyph className="h-10 w-10" />
      </div>
    );
  }
  return <Illustration name={ILLUSTRATION[status]} width={120} className="mx-auto" />;
}

export function PaymentCallback({
  reference,
  communitySlug,
  collectionSlug,
}: {
  reference: string | null;
  communitySlug: string;
  collectionSlug: string;
}) {
  const [view, setView] = useState<View>(
    reference ? { status: "verifying", message: "" } : { status: "error", message: "No payment reference found." },
  );
  const [receipt, setReceipt] = useState<{ receipt: FormattedReceipt; pdfHref: string } | null>(null);

  useEffect(() => {
    if (!reference) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async (attempt: number): Promise<void> => {
      let next: View;
      try {
        const result = await verifyPaymentAction(reference);
        next = viewFor(result);
        if (result.outcome === "completed") {
          const r = await receiptAction(communitySlug, collectionSlug, reference).catch(() => null);
          if (!cancelled) setReceipt(r);
        }
      } catch {
        next = { status: "error", message: "Something went wrong while checking your payment. Contact the organiser and share the reference below." };
      }
      if (cancelled) return;

      if (next.status === "pending") {
        if (attempt + 1 < POLL_ATTEMPTS) {
          setView(next);
          timer = setTimeout(() => void check(attempt + 1), POLL_MS);
          return;
        }
        next = {
          status: "waiting",
          message:
            "Your payment is not confirmed yet. If you paid, you do not need to pay again: it will be confirmed automatically and we will email your receipt. If you did not finish paying, you can start a new payment.",
        };
      }
      setView(next);
    };

    void check(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reference, communitySlug, collectionSlug]);

  return (
    <main className="relative isolate flex min-h-svh flex-col items-center justify-start bg-[var(--color-bg)] px-4 pt-16 pb-12 sm:pt-24">
      <div aria-hidden="true" className="k-ink-pattern absolute inset-x-0 top-0 -z-10 h-56 bg-[var(--color-ink)] sm:h-72" />
      <div className="w-full max-w-md">
        {/* Status card */}
        <div
          className="k-rise rounded-[28px] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-lg)] sm:p-8"
          role="status"
          aria-live="polite"
        >
          <div className="mb-5">
            <StatusMedallion status={view.status} />
          </div>

          <h1 className="text-center text-[30px] font-extrabold leading-[36px] tracking-[-0.035em] text-[var(--color-text)]">
            {HEADINGS[view.status]}
          </h1>

          <p className="mt-3 text-center text-[15px] leading-6 text-[var(--color-text-muted)]">
            {view.message || "This takes a few seconds."}
          </p>

          {view.status === "completed" && (
            <p className="mt-2 text-center text-xs text-[var(--color-text-faint)]">
              A copy of this receipt has been emailed to you.
            </p>
          )}

          {reference && view.status !== "completed" && view.status !== "verifying" && view.status !== "error" && (
            <p className="mt-4 break-all rounded-[var(--radius-sm)] bg-[var(--color-surface-sunken)] px-3 py-2 text-center font-mono text-xs tracking-wide text-[var(--color-text-muted)]">
              {reference}
            </p>
          )}

          {(view.status === "failed" || view.status === "abandoned" || view.status === "waiting") && (
            <a
              href={`/${encodeURIComponent(communitySlug)}/${encodeURIComponent(collectionSlug)}`}
              className={buttonClasses({ size: "lg", className: "mt-5 w-full no-underline" })}
            >
              {view.status === "failed" ? "Try again" : "Start a new payment"}
            </a>
          )}
        </div>

        {/* Receipt */}
        {view.status === "completed" && receipt && (
          <div className="mt-6">
            <ReceiptView receipt={receipt.receipt} pdfHref={receipt.pdfHref} />
          </div>
        )}

        {/* Footer */}
        <p className="mt-8 flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--color-text-muted)]">
          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
          Secured by
          <KolektoMark size={16} title="" />
          Kolekto
        </p>
      </div>
    </main>
  );
}
