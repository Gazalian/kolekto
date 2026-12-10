"use client";

import { Button, TextField } from "@kolekto/ui";
import { ChevronDown, ChevronUp, ImagePlus, Plus, Trash2 } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { removeItemImageAction, uploadItemImageAction } from "./actions.ts";
import { AmountField } from "./AmountField.tsx";
import { IntegerField } from "./IntegerField.tsx";
import { RichTextField } from "../../../../components/RichTextField.tsx";
import { QUANTITY_RANGES } from "./numeric-input.ts";
import { canRemoveOption, quantityProblem, stockLine, type OptionStock } from "./option-stock.ts";
import { ZoomableImage } from "../../../../components/ImageViewer.tsx";

/**
 * What an item-based collection sells (§31), now with an image per item
 * (§4/§16).
 *
 * The same contract as TiersEditor, for the same reason: `id` is carried
 * through every edit and is what the server matches on, so renaming "Blue" to
 * "Royal Blue" keeps whatever already pointed at that item. A name is a label
 * (ADR 0010).
 *
 * Distinct from an option on a tiered collection in what it carries: stock,
 * how many one person may take, and a picture — an aso-ebi order has 40 yards
 * of the blue, and a contributor deciding between the blue and the gold wants
 * to see which is which.
 */
export interface ItemDraft {
  id?: string | undefined;
  name: string;
  description?: string;
  price: string;
  quantityAvailable?: string;
  maxPerOrder?: string;
  /** Set only by the upload control below — never typed in by hand. */
  imageUrl?: string | undefined;
  /** Off sale: kept, with its history, but not offered. Absent on a row never saved. */
  hidden?: boolean;
}

export function emptyItem(): ItemDraft {
  return { name: "", description: "", price: "", quantityAvailable: "", maxPerOrder: "", imageUrl: undefined };
}

export function ItemsEditor({
  items,
  onChange,
  disabled = false,
  slug,
  collectionSlug,
  collectionId,
  published = false,
  stock = {},
  priceLocked = false,
}: {
  items: ItemDraft[];
  onChange: (items: ItemDraft[]) => void;
  disabled?: boolean;
  /** As TiersEditor's: editing a published collection (20261213100000). */
  published?: boolean;
  /** Sold and held units by item id. Only meaningful when `published`. */
  stock?: Readonly<Record<string, OptionStock>>;
  /** A saved item's price is read-only: changing a published price needs collection.change_amount. */
  priceLocked?: boolean;
  /**
   * All three present enables the image control. A draft has to exist before
   * an image can be uploaded against it (the upload is a server action scoped
   * to a real collection id) — so on the creation wizard, where items are
   * chosen before the draft exists, these are left undefined and images are
   * added afterwards, in Settings, where they always are.
   */
  slug?: string;
  collectionSlug?: string;
  collectionId?: string;
}) {
  function update(index: number, patch: Partial<ItemDraft>): void {
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  /** Same contract as TiersEditor's: position in this array becomes `sortOrder`, and ids travel with their rows. */
  function move(index: number, direction: -1 | 1): void {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const moved = next[index]!;
    next[index] = next[target]!;
    next[target] = moved;
    onChange(next);
  }

  const duplicateNames = new Set(
    items
      .map((item) => item.name.trim().toLowerCase())
      .filter((name, index, all) => name !== "" && all.indexOf(name) !== index),
  );

  const canUploadImages = Boolean(slug && collectionSlug && collectionId);

  return (
    <div className="flex flex-col gap-4">
      {items.map((item, index) => {
        const isDuplicate = duplicateNames.has(item.name.trim().toLowerCase());
        const saved = published && Boolean(item.id);
        const rowStock = saved ? (stock[item.id!] ?? { sold: 0, held: 0 }) : undefined;
        const limitProblem = quantityProblem(item.quantityAvailable, rowStock);
        return (
          <div
            key={item.id ?? index}
            className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] p-3"
          >
            {saved && rowStock && (
              <p className="text-xs text-[var(--color-text-muted)]">
                {item.hidden ? (
                  <span className="mr-1 font-medium text-[var(--color-text)]">Off sale ·</span>
                ) : null}
                {stockLine(item.quantityAvailable, rowStock)}
              </p>
            )}
            {items.length > 1 && !disabled && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[var(--color-text-muted)]">Item {index + 1}</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    aria-label={`Move ${item.name || `row ${index + 1}`} up`}
                    disabled={index === 0}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border)] p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-bg)] disabled:opacity-40"
                    onClick={() => move(index, -1)}
                  >
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${item.name || `row ${index + 1}`} down`}
                    disabled={index === items.length - 1}
                    className="rounded-[var(--radius-sm)] border border-[var(--color-border)] p-1 text-[var(--color-text-muted)] hover:bg-[var(--color-bg)] disabled:opacity-40"
                    onClick={() => move(index, 1)}
                  >
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
            {canUploadImages && (
              <ItemImage
                slug={slug!}
                collectionSlug={collectionSlug!}
                collectionId={collectionId!}
                imageUrl={item.imageUrl ?? null}
                disabled={disabled}
                onChanged={(url) => update(index, { imageUrl: url ?? undefined })}
              />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                label="Item"
                placeholder="e.g. Aso-ebi (blue)"
                value={item.name}
                disabled={disabled}
                required
                {...(isDuplicate ? { error: "Two items cannot share a name" } : {})}
                onChange={(event) => update(index, { name: event.target.value })}
              />
              <AmountField
                label="Price"
                placeholder="e.g. 35,000"
                hint={
                  saved
                    ? priceLocked
                      ? "Changing a published price needs permission to change amounts."
                      : "Per item. A new price applies to new orders only; orders already placed keep theirs."
                    : "Per item."
                }
                value={item.price}
                disabled={disabled || (saved && priceLocked)}
                required
                onValueChange={(price) => update(index, { price })}
              />
            </div>
            <RichTextField
              label="Description"
              hint="Optional. What the item is, or what it includes."
              size="compact"
              allowHeadings={false}
              maxLength={500}
              value={item.description ?? ""}
              disabled={disabled}
              onChange={(description) => update(index, { description })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <IntegerField
                label="How many are available"
                hint="Optional. Leave empty if there is no limit."
                range={QUANTITY_RANGES.itemQuantity}
                value={item.quantityAvailable ?? ""}
                disabled={disabled}
                {...(limitProblem ? { error: limitProblem } : {})}
                onValueChange={(value) => update(index, { quantityAvailable: value })}
              />
              <IntegerField
                label="Most one person may take"
                hint="Optional."
                range={QUANTITY_RANGES.itemPerOrder}
                value={item.maxPerOrder ?? ""}
                disabled={disabled}
                onValueChange={(value) => update(index, { maxPerOrder: value })}
              />
            </div>
            {!disabled && (saved || items.length > 1) && (
              <div className="flex flex-wrap items-center gap-4">
                {saved && (
                  <button
                    type="button"
                    className="text-xs font-medium text-[var(--color-primary)] hover:underline"
                    onClick={() => update(index, { hidden: !item.hidden })}
                  >
                    {item.hidden ? "Put back on sale" : "Stop selling"}
                  </button>
                )}
                {items.length > 1 && canRemoveOption(rowStock) && (
                  <button
                    type="button"
                    className="text-xs font-medium text-[var(--color-danger)] hover:underline"
                    onClick={() => onChange(items.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                    Remove item
                  </button>
                )}
                {saved && !canRemoveOption(rowStock) && (
                  <span className="text-xs text-[var(--color-text-muted)]">
                    Ordered before, so it stays in your records. Stop selling it to take it off the page.
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}

      {!disabled && (
        <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...items, emptyItem()])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add another item
        </Button>
      )}
    </div>
  );
}

const ACCEPT = "image/jpeg,image/png,image/webp";
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * One item's picture. A smaller, inline cousin of `CoverUploader` — same
 * validation, same server-only upload path, same "put the screen back to
 * what is stored" behaviour on failure — sized for a card in a list rather
 * than a page of its own.
 */
function ItemImage({
  slug,
  collectionSlug,
  collectionId,
  imageUrl,
  disabled,
  onChanged,
}: {
  slug: string;
  collectionSlug: string;
  collectionId: string;
  imageUrl: string | null;
  disabled: boolean;
  onChanged: (url: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(imageUrl);
  const [isPending, startTransition] = useTransition();

  function choose(file: File | undefined): void {
    setError(null);
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError("Upload a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError("That image is larger than 5 MB.");
      return;
    }

    const localUrl = URL.createObjectURL(file);
    setPreview(localUrl);

    const formData = new FormData();
    formData.append("image", file);

    startTransition(async () => {
      const result = await uploadItemImageAction(slug, collectionSlug, collectionId, formData);
      URL.revokeObjectURL(localUrl);

      if (result.error || !result.url) {
        setPreview(imageUrl);
        setError(result.error ?? "The image could not be uploaded.");
        return;
      }

      // The image just replaced is now nothing's — taken out rather than left
      // as storage nobody can see or delete.
      if (imageUrl) void removeItemImageAction(collectionId, imageUrl);

      setPreview(result.url);
      onChanged(result.url);
    });
  }

  function remove(): void {
    if (!imageUrl) return;
    setError(null);
    startTransition(async () => {
      const result = await removeItemImageAction(collectionId, imageUrl);
      if (result.error) {
        setError(result.error);
        return;
      }
      setPreview(null);
      onChanged(null);
    });
  }

  return (
    <div className="flex items-center gap-3">
      {preview ? (
        // Large enough to check, whole whatever its shape; tap to see it as contributors will.
        <div className="w-28 shrink-0">
          <ZoomableImage src={preview} alt="Item photo" className="aspect-square w-28" rounded="rounded-[var(--radius-md)]" />
        </div>
      ) : (
        <div className="flex aspect-square w-28 flex-shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--color-border)] text-[var(--color-text-muted)]">
          <ImagePlus className="h-5 w-5" aria-hidden="true" />
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        aria-label="Photo"
        onChange={(event) => {
          choose(event.target.files?.[0]);
          event.target.value = "";
        }}
      />

      <div className="flex flex-col gap-1">
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled || isPending}
            onClick={() => inputRef.current?.click()}
          >
            {/* The preview is a local object URL, set the instant a file is
                chosen — so "Replace image" would otherwise appear while the
                upload is still in flight, and an organiser who saved at that
                moment would lose the image without being told. */}
            {isPending ? "Uploading…" : preview ? "Replace image" : "Add image"}
          </Button>
          {preview && (
            <Button type="button" variant="ghost" size="sm" disabled={disabled || isPending} onClick={remove}>
              Remove
            </Button>
          )}
        </div>
        {error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
      </div>
    </div>
  );
}

/** The payload shape `setCollectionItemsAction` validates. Empty optional fields are dropped rather than sent as "". */
export function itemsToPayload(items: ItemDraft[]): Record<string, unknown>[] {
  return items.map((item, index) => ({
    ...(item.id ? { id: item.id } : {}),
    name: item.name.trim(),
    ...(item.description?.trim() ? { description: item.description.trim() } : {}),
    price: item.price.trim(),
    ...(item.quantityAvailable?.trim() ? { quantityAvailable: Number(item.quantityAvailable.trim()) } : {}),
    ...(item.maxPerOrder?.trim() ? { maxPerOrder: Number(item.maxPerOrder.trim()) } : {}),
    ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
    ...(item.hidden !== undefined ? { hidden: item.hidden } : {}),
    sortOrder: index,
  }));
}
