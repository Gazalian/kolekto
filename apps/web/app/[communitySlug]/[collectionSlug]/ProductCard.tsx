"use client";

import { ImageOff, ShoppingBag, Trash2 } from "lucide-react";
import { ZoomableImage } from "../../../components/ImageViewer.tsx";
import { QuantityStepper } from "../../../components/QuantityStepper.tsx";
import { RichText } from "../../../lib/rich-text.tsx";

/**
 * One thing a contributor can buy — an item, a package, a ticket type — laid
 * out like a product in a shop: the picture large and whole (tap to look
 * closer), then the name, the price, what is left, and the control to add it.
 *
 * It shows and collects a choice; it decides nothing. Prices, stock and limits
 * are the server's, resolved again before any payment starts.
 */
export function ProductCard({
  name,
  description,
  price,
  imageUrl,
  showImageSlot,
  remaining,
  perOrderLimit,
  ceiling,
  quantity,
  subtotal,
  onAdd,
  onQuantityChange,
  onRemove,
  addLabel = "Add",
  unit = "item",
}: {
  name: string;
  description: string | null;
  /** Formatted, e.g. "₦5,000". */
  price: string;
  imageUrl: string | null;
  /** Keep a picture-sized slot even without a picture (a catalogue); false for ticket types. */
  showImageSlot: boolean;
  /** Left in stock right now; null = unlimited. */
  remaining: number | null;
  perOrderLimit: number | null;
  /** Most that can be chosen in this order (stock, per-order limit, 1000). 0 = sold out. */
  ceiling: number;
  /** In the order, or null when not chosen. */
  quantity: number | null;
  /** Formatted subtotal for the chosen quantity. */
  subtotal?: string | null;
  /** Absent in the organiser's preview, which cannot order. */
  onAdd?: () => void;
  onQuantityChange?: (next: number) => void;
  onRemove?: () => void;
  addLabel?: string;
  unit?: string;
}) {
  const soldOut = ceiling <= 0 || remaining === 0;
  const chosen = quantity !== null;
  const interactive = Boolean(onAdd && onQuantityChange && onRemove);
  const atLimit = chosen && quantity >= ceiling && ceiling > 0;

  return (
    <article
      className={[
        "group flex h-full flex-col overflow-hidden rounded-[var(--radius-xl)] border bg-[var(--color-surface)] transition-[border-color,box-shadow] duration-[var(--duration-base)]",
        chosen
          ? "border-[var(--color-primary)] shadow-[0_0_0_1px_var(--color-primary),var(--shadow-md)]"
          : soldOut
            ? "border-dashed border-[var(--color-border)] opacity-70"
            : "border-[var(--color-border)] shadow-[var(--shadow-sm)] hover:border-[var(--color-border-strong)] hover:shadow-[var(--shadow-md)]",
      ].join(" ")}
    >
      {showImageSlot && (
        <div className="relative p-2 pb-0">
          {imageUrl ? (
            <ZoomableImage src={imageUrl} alt={name} className="aspect-square w-full" rounded="rounded-[calc(var(--radius-xl)-6px)]" />
          ) : (
            <div
              aria-hidden="true"
              className="flex aspect-[4/3] w-full items-center justify-center rounded-[calc(var(--radius-xl)-6px)] bg-[var(--color-surface-sunken)] text-[var(--color-text-faint)]"
            >
              <ImageOff className="h-7 w-7" />
            </div>
          )}
          {soldOut && (
            <span className="pointer-events-none absolute left-4 top-4 rounded-[var(--radius-pill)] bg-[var(--color-ink)] px-2.5 py-1 text-xs font-bold text-[var(--color-on-ink)]">
              Sold out
            </span>
          )}
          {chosen && (
            <span className="pointer-events-none absolute right-4 top-4 rounded-[var(--radius-pill)] bg-[var(--color-primary)] px-2.5 py-1 text-xs font-bold text-[var(--color-primary-fg)]">
              {quantity} in order
            </span>
          )}
        </div>
      )}

      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[16px] font-bold leading-5 tracking-[-0.01em] text-[var(--color-text)]">{name}</h3>
          <span className="shrink-0 text-[17px] font-extrabold tabular-nums text-[var(--color-primary-strong)]">{price}</span>
        </div>

        {description && (
          <RichText compact source={description} className="line-clamp-3 text-sm leading-5 text-[var(--color-text-muted)]" />
        )}

        <div className="flex flex-wrap gap-1.5 text-xs font-medium">
          {soldOut ? (
            !showImageSlot && (
              <span className="rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] px-2 py-0.5 text-[var(--color-text-muted)]">
                Sold out
              </span>
            )
          ) : remaining !== null ? (
            <span
              className={
                remaining <= 5
                  ? "rounded-[var(--radius-pill)] bg-[var(--color-warning-bg)] px-2 py-0.5 text-[var(--color-warning-text)]"
                  : "rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] px-2 py-0.5 text-[var(--color-text-muted)]"
              }
            >
              {remaining <= 5 ? `Only ${remaining} left` : `${remaining} available`}
            </span>
          ) : null}
          {perOrderLimit !== null && !soldOut && (
            <span className="rounded-[var(--radius-pill)] bg-[var(--color-surface-sunken)] px-2 py-0.5 text-[var(--color-text-muted)]">
              Max {perOrderLimit} per order
            </span>
          )}
        </div>

        {interactive && (
          <div className="mt-auto pt-2">
            {chosen ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <QuantityStepper value={quantity} min={1} max={Math.max(1, ceiling)} onChange={onQuantityChange!} label={name} />
                  {subtotal && <span className="text-sm font-bold tabular-nums text-[var(--color-text)]">{subtotal}</span>}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[var(--color-text-muted)]" aria-live="polite">
                    {atLimit
                      ? remaining !== null && remaining <= (perOrderLimit ?? Infinity)
                        ? `That is all that is left.`
                        : `That is the most one order can take.`
                      : ""}
                  </span>
                  <button
                    type="button"
                    onClick={onRemove}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-[var(--radius-md)] px-2 text-xs font-semibold text-[var(--color-text-muted)] hover:text-[var(--color-danger)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={onAdd}
                disabled={soldOut}
                className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-ink)] px-4 text-[15px] font-bold text-[var(--color-on-ink)] transition-[transform,opacity] duration-[var(--duration-fast)] hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:bg-[var(--color-surface-sunken)] disabled:text-[var(--color-text-faint)]"
                aria-label={soldOut ? `${name} is sold out` : `${addLabel} ${name}`}
              >
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                {soldOut ? "Sold out" : `${addLabel} ${unit === "ticket" ? "ticket" : ""}`.trim()}
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
