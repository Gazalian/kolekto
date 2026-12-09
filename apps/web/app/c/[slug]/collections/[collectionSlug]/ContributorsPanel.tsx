"use client";

import { Badge, Banner, Button, buttonClasses, Card, CardBody, Dialog } from "@kolekto/ui";
import { Download, ExternalLink, Search, UserCheck } from "lucide-react";
import { type ReactNode, useMemo, useState, useTransition } from "react";
import {
  contributorDetailAction,
  exportContributorsAction,
  listContributorsAction,
} from "./contributor-actions.ts";
import {
  answerEntries,
  CONTRIBUTOR_EXPORT_GROUP_ORDER,
  contributorExportFields,
  defaultContributorExportKeys,
  nairaText,
  primaryIdentifier,
  purchaseSummary,
  receiptLinks,
  watDateTime,
  type ContributorExportField,
  type ContributorFieldDef,
  type ContributorView,
} from "./contributor-register.ts";
import { StatusBadge } from "../../../../../components/StatusBadge.tsx";

/**
 * The register's server filter. Acknowledging a payment is no longer part of
 * the workflow (a verified payment is successful without it), so only "all".
 */
type Filter = "all";

/**
 * The contributor register (design §2.3–2.6).
 *
 * A list of people who have successfully paid — not a transaction log. Failed
 * and pending attempts never reach it. A row carries what an organiser reads
 * at a glance, shaped by the collection: who, one identifying value (Member
 * ID, else the first answered question), what they bought and how many (tiers,
 * tickets, items — absent on a fixed or open amount), the payment reference,
 * when (WAT), how much and that it succeeded. Everything else is in the
 * details dialog, and contact details only there or in an export the
 * organiser chose them for.
 *
 * Paged, filtered and searched on the server; this component never holds the
 * whole collection.
 */
export function ContributorsPanel({
  slug,
  collectionSlug,
  fields,
  firstPage,
  firstTotal,
  counts,
  flags,
  permissions,
}: {
  slug: string;
  collectionSlug: string;
  fields: ContributorFieldDef[];
  firstPage: ContributorView[];
  firstTotal: number;
  counts: { contributions: number };
  flags: { hasOptions: boolean; isEvent: boolean; isRecurring: boolean; isManaged: boolean };
  permissions: { canExport: boolean; canViewContact: boolean };
}) {
  const [rows, setRows] = useState<ContributorView[]>(firstPage);
  const [total, setTotal] = useState(firstTotal);
  const filter: Filter = "all";
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState<{ tone: "danger" | "success" | "info"; text: string } | null>(null);
  const [detail, setDetail] = useState<ContributorView | null>(null);
  // Whether the full row (contact details included, when permitted) has arrived.
  const [detailState, setDetailState] = useState<"loading" | "ready" | "error">("ready");
  const [exportOpen, setExportOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  function load(next: { filter: Filter; search: string; append: boolean }): void {
    setMessage(null);
    startTransition(async () => {
      const result = await listContributorsAction(slug, collectionSlug, {
        search: next.search,
        filter: next.filter,
        offset: next.append ? rows.length : 0,
      });
      if (result.error || !result.rows) {
        setMessage({ tone: "danger", text: result.error ?? "The list could not be loaded." });
        return;
      }
      setRows(next.append ? [...rows, ...result.rows] : result.rows);
      setTotal(result.total ?? 0);
    });
  }

  function submitSearch(): void {
    const trimmed = searchInput.trim();
    setSearch(trimmed);
    load({ filter, search: trimmed, append: false });
  }

  function openDetail(row: ContributorView): void {
    setDetail(row);
    setDetailState("loading");
    startTransition(async () => {
      const result = await contributorDetailAction(slug, collectionSlug, row.id);
      // Only if this row is still the one open.
      setDetail((current) => (current && current.id === row.id && result.row ? result.row : current));
      setDetailState(result.row ? "ready" : "error");
    });
  }

  // What the "what for" column is called on this collection.
  const shape: RowShape = {
    purchase: flags.hasOptions || flags.isRecurring,
    purchaseLabel: flags.isEvent ? "Tickets" : flags.hasOptions ? "Purchase" : "Period",
    isEvent: flags.isEvent,
  };

  if (counts.contributions === 0) {
    return (
      <Card>
        <CardBody className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold text-[var(--color-text)]">No contributions yet</h2>
          <p className="text-sm text-[var(--color-text-muted)]">
            When someone pays successfully, they appear here with the details you asked for. Failed or unfinished
            payments never appear.
          </p>
        </CardBody>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-[var(--color-text-muted)]">
          <span className="font-semibold tabular-nums text-[var(--color-text)]">{counts.contributions.toLocaleString()}</span>{" "}
          successful {counts.contributions === 1 ? "payment" : "payments"}, each counted the moment the payment provider
          confirms it.
        </p>
        {permissions.canExport && (
          <Button variant="secondary" size="sm" onClick={() => setExportOpen(true)}>
            <Download className="h-4 w-4" aria-hidden="true" /> Export
          </Button>
        )}
      </div>

      <form
        className="flex gap-2"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          submitSearch();
        }}
      >
        <label className="sr-only" htmlFor="contributor-search">
          Search contributors
        </label>
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-text-faint)]" aria-hidden="true" />
          <input
            id="contributor-search"
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Name, reference or an answer"
            maxLength={100}
            className="h-10 w-full rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] pl-9 pr-3 text-sm text-[var(--color-text)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
          />
        </div>
        <Button type="submit" variant="secondary" loading={isPending}>
          Search
        </Button>
      </form>

      {message && <Banner tone={message.tone}>{message.text}</Banner>}

      <Card>
        <CardBody className="p-0">
          {rows.length === 0 ? (
            <p className="p-4 text-sm text-[var(--color-text-muted)]">
              {search ? `Nobody matches “${search}”.` : "Nobody here yet."}
            </p>
          ) : (
            <>
              <ContributorHeader shape={shape} />
              <ul className="divide-y divide-[var(--color-border)]" aria-label="Contributors">
                {rows.map((row) => (
                  <ContributorRowItem
                    key={row.id}
                    row={row}
                    fields={fields}
                    shape={shape}
                    onOpen={() => openDetail(row)}
                  />
                ))}
              </ul>
            </>
          )}
        </CardBody>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]">
        <span>
          Showing {rows.length.toLocaleString()} of {total.toLocaleString()}
        </span>
        {rows.length < total && (
          <Button variant="secondary" size="sm" loading={isPending} onClick={() => load({ filter, search, append: true })}>
            Show more
          </Button>
        )}
      </div>

      <Dialog
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail?.name ?? "Contribution"}
        {...(detail ? { description: `${nairaText(detail.amountKobo)} · ${watDateTime(detail.capturedAt)}` } : {})}
        className="max-w-lg"
      >
        {detail && (
          <ContributorDetail
            row={detail}
            fields={fields}
            shape={shape}
            canViewContact={permissions.canViewContact}
            receipt={receiptLinks(slug, collectionSlug, detail.reference)}
            state={detailState}
          />
        )}
      </Dialog>

      {permissions.canExport && (
        <ExportDialog
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          slug={slug}
          collectionSlug={collectionSlug}
          fields={fields}
          flags={flags}
          canViewContact={permissions.canViewContact}
          filter={filter}
          search={search}
        />
      )}
    </div>
  );
}

/** Which columns a row has, from the collection's own configuration. */
interface RowShape {
  /** Tiers, items or periods: a "what for" column. Absent on a fixed or open amount. */
  purchase: boolean;
  purchaseLabel: string;
  isEvent: boolean;
}

const ROW_GRID = (shape: RowShape) =>
  shape.purchase
    ? "sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_minmax(7.5rem,auto)]"
    : "sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(7.5rem,auto)]";

function ContributorHeader({ shape }: { shape: RowShape }) {
  return (
    <div
      aria-hidden="true"
      className={`hidden gap-4 border-b border-[var(--color-border)] px-4 py-2 font-mono text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--color-text-muted)] sm:grid ${ROW_GRID(shape)}`}
    >
      <span>Contributor</span>
      {shape.purchase && <span>{shape.purchaseLabel}</span>}
      <span>Reference · paid</span>
      <span className="text-right">Amount</span>
    </div>
  );
}

function ContributorRowItem({
  row,
  fields,
  shape,
  onOpen,
}: {
  row: ContributorView;
  fields: ContributorFieldDef[];
  shape: RowShape;
  onOpen: () => void;
}) {
  const purchase = purchaseSummary(row.lines, { isEvent: shape.isEvent });
  const what = [purchase, row.cycleKey ? `Period ${row.cycleKey}` : null].filter(Boolean).join(" · ");
  const id = primaryIdentifier(fields, row);

  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-3 py-3 text-left transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] sm:items-center sm:px-4 ${ROW_GRID(shape)}`}
      >
        {/* Who, and the one value that tells two people with the same name apart. */}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-semibold text-[var(--color-text)]">{row.name}</span>
            {row.isMember && (
              <Badge tone="neutral" icon={<UserCheck aria-hidden="true" />}>
                Member
              </Badge>
            )}
          </span>
          {id && (
            <span className="truncate text-xs text-[var(--color-text-muted)]">
              {id.label}: <span className="font-medium text-[var(--color-text)]">{id.value}</span>
            </span>
          )}
          {row.personPayments > 1 && (
            <span className="text-xs text-[var(--color-text-faint)]">Paid {row.personPayments} times</span>
          )}
        </span>

        {/* Amount and status: top right on a phone, last column on a wide screen. */}
        <span className="col-start-2 row-start-1 flex shrink-0 flex-col items-end gap-1 sm:order-last sm:col-start-auto sm:row-start-auto">
          <span className="text-sm font-semibold tabular-nums text-[var(--color-text)]">{nairaText(row.amountKobo)}</span>
          <StatusBadge domain="payment" value="successful" variant="dot" />
        </span>

        {shape.purchase && (
          <span className="col-span-2 min-w-0 text-xs text-[var(--color-text)] sm:col-span-1 sm:text-sm">
            {what ? (
              <>
                <span className="sr-only">{shape.purchaseLabel}: </span>
                {what}
              </>
            ) : (
              <span className="text-[var(--color-text-faint)]">—</span>
            )}
          </span>
        )}

        <span className="col-span-2 flex min-w-0 flex-col gap-0.5 sm:col-span-1">
          <span className="truncate font-mono text-[11px] text-[var(--color-text-muted)]" title={row.reference}>
            <span className="sr-only">Reference </span>
            {row.reference}
          </span>
          <span className="text-xs text-[var(--color-text-faint)]">
            <span className="sr-only">Paid </span>
            {watDateTime(row.capturedAt)}
          </span>
        </span>
      </button>
    </li>
  );
}

function ContributorDetail({
  row,
  fields,
  shape,
  canViewContact,
  receipt,
  state,
}: {
  row: ContributorView;
  fields: ContributorFieldDef[];
  shape: RowShape;
  canViewContact: boolean;
  receipt: { page: string; pdf: string };
  /** Whether the full row (with contact details, when permitted) has been fetched. */
  state: "loading" | "ready" | "error";
}) {
  const answers = answerEntries(fields, row.answers, { includeEmpty: true });
  const id = primaryIdentifier(fields, row);

  return (
    <div className="flex max-h-[70vh] flex-col gap-5 overflow-y-auto">
      <div className="flex items-end justify-between gap-3 rounded-[var(--radius-md)] bg-[var(--color-bg)] p-3">
        <div>
          <p className="text-xs text-[var(--color-text-muted)]">Contribution</p>
          <p className="text-2xl font-semibold tabular-nums text-[var(--color-text)]">{nairaText(row.amountKobo)}</p>
        </div>
        <StatusBadge domain="payment" value="successful" />
      </div>

      <DetailSection title="Payment">
        <DetailRow label="Date paid" value={watDateTime(row.capturedAt)} />
        {row.totalChargedKobo !== row.amountKobo && (
          <DetailRow label="Paid including fees" value={nairaText(row.totalChargedKobo)} />
        )}
        <DetailRow label="Payment reference" value={row.reference} mono />
        <DetailRow label="Contribution ID" value={row.id} mono />
        {row.personPayments > 1 && (
          <DetailRow
            label="From this person"
            value={`${row.personPayments} payments · ${nairaText(row.personTotalKobo)} in all`}
          />
        )}
      </DetailSection>

      {(row.lines.length > 0 || row.cycleKey) && (
        <DetailSection title={shape.purchaseLabel}>
          {row.lines.map((line, index) => (
            <DetailRow
              key={`${line.name ?? "option"}-${index}`}
              label={purchaseSummary([line], { isEvent: shape.isEvent }) ?? "Option"}
              value={nairaText(line.amountKobo)}
            />
          ))}
          {row.cycleKey && <DetailRow label="Period" value={row.cycleKey} />}
        </DetailSection>
      )}

      {row.attendeeNames.length > 0 && (
        <section className="flex flex-col gap-1">
          <DetailHeading>Attendees</DetailHeading>
          <ul className="text-sm text-[var(--color-text)]">
            {row.attendeeNames.map((name, index) => (
              <li key={`${name}-${index}`} className="py-1">
                {name}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* What the organiser asked: never mixed with contact details or what was bought. */}
      {(answers.length > 0 || row.isMember) && (
        <DetailSection title="Identification and answers">
          <DetailRow label="Saved member" value={row.isMember ? "Yes" : "No (guest)"} />
          {row.memberCode && <DetailRow label="Member ID" value={row.memberCode} />}
          {answers.map((entry) => (
            <DetailRow
              key={entry.key}
              label={entry.removed ? `${entry.label} (question removed)` : entry.label}
              value={entry.value === "" ? "—" : entry.value}
              strong={!row.memberCode && id?.label === entry.label && id.value === entry.value}
            />
          ))}
        </DetailSection>
      )}

      {/* The payment's contact details, as entered at checkout. */}
      <DetailSection title="Contact">
        {!canViewContact ? (
          <p className="py-2 text-sm text-[var(--color-text-muted)]">
            Contact details are visible to officers with the contact permission.
          </p>
        ) : state === "loading" ? (
          <p className="py-2 text-sm text-[var(--color-text-muted)]">Loading…</p>
        ) : state === "error" ? (
          <p className="py-2 text-sm text-[var(--color-danger)]" role="alert">
            Contact details could not be loaded. Close this and open it again.
          </p>
        ) : (
          <>
            <DetailRow label="Email" value={row.email ?? "—"} />
            <DetailRow label="Phone" value={row.phone ?? "—"} />
          </>
        )}
      </DetailSection>

      <div className="flex flex-wrap gap-2 border-t border-[var(--color-border)] pt-3">
        <a
          href={receipt.page}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClasses({ variant: "secondary", size: "sm" })}
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" /> View receipt
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a href={receipt.pdf} className={buttonClasses({ variant: "ghost", size: "sm" })}>
          <Download className="h-4 w-4" aria-hidden="true" /> Receipt PDF
        </a>
      </div>
      <p className="text-xs text-[var(--color-text-muted)]">
        Received: confirmed by the payment provider and recorded by Kolekto. The payment reference is also the
        reference the payment provider holds. Fees and when the money can be withdrawn are under Activity → Payments.
      </p>
    </div>
  );
}

function DetailHeading({ children }: { children: ReactNode }) {
  return <h3 className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">{children}</h3>;
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <DetailHeading>{title}</DetailHeading>
      <dl className="divide-y divide-[var(--color-border)] text-sm">{children}</dl>
    </section>
  );
}

function DetailRow({
  label,
  value,
  mono = false,
  strong = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-2">
      <dt className="text-[var(--color-text-muted)]">{label}</dt>
      <dd
        className={
          mono
            ? "break-all font-mono text-xs text-[var(--color-text)]"
            : `text-right text-[var(--color-text)] ${strong ? "font-semibold" : ""}`
        }
      >
        {value}
      </dd>
    </div>
  );
}

function ExportDialog({
  open,
  onClose,
  slug,
  collectionSlug,
  fields,
  flags,
  canViewContact,
  filter,
  search,
}: {
  open: boolean;
  onClose: () => void;
  slug: string;
  collectionSlug: string;
  fields: ContributorFieldDef[];
  flags: { hasOptions: boolean; isEvent: boolean; isRecurring: boolean; isManaged: boolean };
  canViewContact: boolean;
  filter: Filter;
  search: string;
}) {
  const available = useMemo(
    () =>
      contributorExportFields({ fields, ...flags }).filter((field) => !field.sensitive || canViewContact),
    [fields, flags, canViewContact],
  );
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(defaultContributorExportKeys(available)));
  const [message, setMessage] = useState<{ tone: "danger" | "success"; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const byGroup = useMemo(() => {
    const map = new Map<string, ContributorExportField[]>();
    for (const field of available) map.set(field.group, [...(map.get(field.group) ?? []), field]);
    return map;
  }, [available]);

  function toggle(key: string, on: boolean): void {
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  const scope = [
    "everyone",
    search ? `matching “${search}”` : null,
  ]
    .filter(Boolean)
    .join(", ");

  function download(): void {
    setMessage(null);
    startTransition(async () => {
      // Sent in the order the list shows them, so the file's columns follow it.
      const keys = available.map((field) => field.key).filter((key) => chosen.has(key));
      const result = await exportContributorsAction(slug, collectionSlug, { fieldKeys: keys, filter, search });
      if (result.error || !result.filename) {
        setMessage({ tone: "danger", text: result.error ?? "The export could not be produced." });
        return;
      }
      const blob = new Blob([result.csv ?? ""], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage({
        tone: "success",
        text:
          result.rowCount === 0
            ? "Nobody matched, so the file has its headings and no rows."
            : `Exported ${result.rowCount} ${result.rowCount === 1 ? "contribution" : "contributions"}.`,
      });
    });
  }

  const sensitiveChosen = available.some((field) => field.sensitive && chosen.has(field.key));

  return (
    <Dialog open={open} onClose={onClose} title="Export contributors" description={`CSV · ${scope}`} className="max-w-lg">
      <div className="flex max-h-[70vh] flex-col gap-4 overflow-y-auto">
        <div className="flex gap-3 text-xs">
          <button
            type="button"
            className="font-medium text-[var(--color-primary)] hover:underline"
            onClick={() => setChosen(new Set(available.map((field) => field.key)))}
          >
            Select all
          </button>
          <button
            type="button"
            className="font-medium text-[var(--color-primary)] hover:underline"
            onClick={() => setChosen(new Set())}
          >
            Clear all
          </button>
        </div>

        {CONTRIBUTOR_EXPORT_GROUP_ORDER.filter((group) => (byGroup.get(group) ?? []).length > 0).map((group) => (
          <fieldset key={group} className="flex flex-col gap-2">
            <legend className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
              {group === "Questions" ? "Your questions" : group}
            </legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(byGroup.get(group) ?? []).map((field) => (
                <label key={field.key} className="flex items-center gap-2 text-sm text-[var(--color-text)]">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={chosen.has(field.key)}
                    onChange={(event) => toggle(field.key, event.target.checked)}
                  />
                  {field.label}
                </label>
              ))}
            </div>
          </fieldset>
        ))}

        {sensitiveChosen && (
          <Banner tone="info">This file will contain email addresses or phone numbers. Keep it somewhere private.</Banner>
        )}
        {message && <Banner tone={message.tone}>{message.text}</Banner>}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button loading={isPending} disabled={chosen.size === 0} onClick={download}>
            <Download className="h-4 w-4" aria-hidden="true" /> Download CSV
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
