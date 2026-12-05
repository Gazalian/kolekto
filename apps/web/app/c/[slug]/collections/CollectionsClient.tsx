"use client";

import type { Collection } from "@kolekto/db";
import { Badge, buttonClasses, EmptyState, Illustration, PageHeader, TextField } from "@kolekto/ui";
import { Gift, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AMOUNT_MODEL_LABEL,
  describeAmount,
  formatDate,
  STATUS_LABEL,
  STATUS_TONE,
  type CollectionStatus,
} from "../../../../lib/collection-display.ts";

const FILTERS = [
  { key: "all", label: "All" },
  { key: "active", label: "Open" },
  { key: "draft", label: "Drafts" },
  { key: "closed", label: "Closed" },
  { key: "archived", label: "Archived" },
] as const;

type FilterKey = (typeof FILTERS)[number]["key"];

/** The Button component renders a <button>; a navigation needs an anchor, so this carries the same visual weight without pretending to be one. */
function PrimaryLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className={buttonClasses()}>
      {children}
    </Link>
  );
}

function matchesFilter(collection: Collection, filter: FilterKey): boolean {
  switch (filter) {
    case "all":
      return collection.status !== "archived";
    case "active":
      return collection.status === "active" || collection.status === "scheduled" || collection.status === "paused";
    case "draft":
      return collection.status === "draft";
    case "closed":
      return collection.status === "closed";
    case "archived":
      return collection.status === "archived";
  }
}

export function CollectionsClient({
  slug,
  collections,
  canCreate,
  initialFilter,
}: {
  slug: string;
  collections: Collection[];
  canCreate: boolean;
  /** From `?filter=` (the overview's "Live now" link); anything unknown falls back to All. */
  initialFilter?: string | undefined;
}) {
  const [filter, setFilter] = useState<FilterKey>(
    FILTERS.find((f) => f.key === initialFilter)?.key ?? "all",
  );
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return collections.filter(
      (collection) => matchesFilter(collection, filter) && (!q || collection.name.toLowerCase().includes(q)),
    );
  }, [collections, filter, query]);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader
        eyebrow="Collections"
        title="Collections"
        description="Every collection keeps its own record and its own balance."
        actions={
          canCreate ? (
            <PrimaryLink href={`/c/${slug}/collections/new`}>
              <Plus className="h-4 w-4" aria-hidden="true" /> New collection
            </PrimaryLink>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="k-scroll-x -mx-4 overflow-x-auto px-4 lg:mx-0 lg:px-0">
          <div className="flex w-max gap-1 rounded-[var(--radius-pill)] border border-[var(--color-border)] bg-[var(--color-surface)] p-1 shadow-[var(--shadow-sm)]">
            {FILTERS.map((option) => {
              const count = collections.filter((c) => matchesFilter(c, option.key)).length;
              const on = filter === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setFilter(option.key)}
                  aria-pressed={on}
                  className={
                    "inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-pill)] px-3.5 text-sm font-semibold transition-colors duration-[var(--duration-fast)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] " +
                    (on
                      ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)] shadow-[var(--shadow-sm)]"
                      : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]")
                  }
                >
                  {option.label}
                  <span aria-hidden="true" className={"font-mono text-[11px] " + (on ? "text-[var(--color-primary-fg)] opacity-80" : "text-[var(--color-text-faint)]")}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        {collections.length > 0 && (
          <div className="w-full lg:max-w-xs">
            <TextField
              label="Search"
              placeholder="Search collections by name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={<Gift className="h-8 w-8" aria-hidden="true" />}
          illustration={collections.length === 0 ? <Illustration name="empty-collections" width={200} /> : undefined}
          title={collections.length === 0 ? "No collections yet" : "Nothing here"}
          description={
            collections.length === 0
              ? "Create your first collection to start collecting toward one purpose."
              : "No collection matches this filter."
          }
          {...(collections.length === 0 && canCreate
            ? { action: <PrimaryLink href={`/c/${slug}/collections/new`}>Create a collection</PrimaryLink> }
            : {})}
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((collection) => (
            <li key={collection.id}>
              <Link
                href={`/c/${slug}/collections/${collection.slug}`}
                className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 transition-colors hover:border-[var(--color-border-strong)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[var(--color-text)]">{collection.name}</span>
                  <Badge tone={STATUS_TONE[collection.status as CollectionStatus]}>
                    {STATUS_LABEL[collection.status as CollectionStatus]}
                  </Badge>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--color-text-muted)]">
                  <span>{AMOUNT_MODEL_LABEL[collection.amount_model]}</span>
                  {/* A configured amount, labelled as one. Nothing on this
                      screen says "collected" — no contribution exists yet. */}
                  <span>Contribution: {describeAmount(collection)}</span>
                  {collection.deadline_at && <span>Deadline: {formatDate(collection.deadline_at)}</span>}
                </div>
              </Link>
              {/* A draft is unfinished work, so the first thing offered is
                  finishing it — not the management screens for a collection
                  nobody can see yet (M7.6 part A4). */}
              {collection.status === "draft" && canCreate && (
                <Link
                  href={`/c/${slug}/collections/${collection.slug}/continue`}
                  className="inline-flex items-center gap-1 self-start rounded-[var(--radius-pill)] bg-[var(--color-accent-bg)] px-3 py-1.5 text-xs font-bold text-[var(--color-accent-text)] hover:underline"
                >
                  Continue setting this up →
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
