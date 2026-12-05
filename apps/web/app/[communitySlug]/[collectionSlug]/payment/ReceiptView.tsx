import { buttonClasses, KolektoMark, Money, Perforation } from "@kolekto/ui";
import { Check, Download } from "lucide-react";
import type { FormattedReceipt } from "../../../../lib/payments/receipt-format.ts";

/**
 * The receipt as a paper slip: torn edges top and bottom, a perforation
 * between who-paid and what-was-paid, the reference in mono. Every figure is
 * shown once, exactly as the formatter wrote it.
 */
export function ReceiptView({ receipt, pdfHref }: { receipt: FormattedReceipt; pdfHref: string }) {
  return (
    <div className="k-rise [filter:drop-shadow(0_1px_1px_rgb(15_76_58/0.06))_drop-shadow(0_10px_24px_rgb(15_76_58/0.10))]">
      <section aria-labelledby="receipt-title" className="k-slip bg-[var(--color-surface)] px-5 pb-9 pt-9 sm:px-7">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
              <KolektoMark size={16} title="" />
              {receipt.title}
            </p>
            <h2 id="receipt-title" className="mt-3 text-[20px] font-extrabold leading-6 tracking-[-0.025em] text-[var(--color-text)]">
              {receipt.collectionName}
            </h2>
            <p className="mt-0.5 text-sm text-[var(--color-text-muted)]">{receipt.communityName}</p>
          </div>
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-bg)] text-[var(--color-success)]">
            <Check className="h-5 w-5" strokeWidth={2.75} aria-hidden="true" />
          </span>
        </div>

        <dl className="mt-5 flex flex-col text-sm">
          <div className="flex flex-col gap-1.5 rounded-[var(--radius-md)] border-2 border-dashed border-[var(--color-border-strong)] px-3.5 py-2.5">
            <dt className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--color-text-muted)]">Reference</dt>
            <dd className="break-all font-mono text-[13px] font-semibold tracking-[0.04em] text-[var(--color-text)]">{receipt.reference}</dd>
          </div>
          <div className="flex justify-between gap-3 pb-1.5 pt-3">
            <dt className="text-[var(--color-text-muted)]">Date</dt>
            <dd className="text-right font-medium text-[var(--color-text)]">{receipt.paidOn}</dd>
          </div>
          {receipt.payer.map((row) => (
            <div key={row.label} className="flex justify-between gap-3 py-1.5">
              <dt className="text-[var(--color-text-muted)]">{row.label}</dt>
              <dd className="break-all text-right font-medium text-[var(--color-text)]">{row.value}</dd>
            </div>
          ))}
        </dl>

        <Perforation ground="var(--color-bg)" className="-mx-5 my-4 sm:-mx-7" />

        <ul className="flex flex-col text-sm">
          {receipt.items.map((item, i) => (
            <li key={i} className="flex justify-between gap-3 py-1.5">
              <span className="text-[var(--color-text)]">{item.description}</span>
              <span className="shrink-0 tabular-nums font-medium text-[var(--color-text)]">{item.amount}</span>
            </li>
          ))}
        </ul>

        <dl className="mt-2 flex flex-col border-t border-dashed border-[var(--color-border-strong)] pt-2 text-sm">
          {receipt.amounts.map((row) =>
            row.emphasis ? (
              <div key={row.label} className="mt-2 flex items-end justify-between gap-3 rounded-[var(--radius-md)] bg-[var(--color-success-bg)] px-3.5 py-3">
                <dt className="pb-1 font-bold text-[var(--color-text)]">{row.label}</dt>
                <dd className="text-[var(--color-primary-strong)]">
                  <Money value={row.value} size="lg" weight="extrabold" />
                </dd>
              </div>
            ) : (
              <div key={row.label} className="flex justify-between gap-3 py-1.5">
                <dt className="text-[var(--color-text-muted)]">{row.label}</dt>
                <dd className="tabular-nums text-[var(--color-text)]">{row.value}</dd>
              </div>
            ),
          )}
        </dl>

        {receipt.note && (
          <p className="mt-4 text-xs leading-relaxed text-[var(--color-text-muted)]">{receipt.note}</p>
        )}

        <a href={pdfHref} download className={buttonClasses({ size: "lg", className: "mt-5 w-full no-underline" })}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download receipt (PDF)
        </a>
      </section>
    </div>
  );
}
