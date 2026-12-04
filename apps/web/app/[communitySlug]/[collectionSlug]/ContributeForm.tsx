"use client";

import { fromNaira } from "@kolekto/domain";
import { Banner, Button, Money, SelectField, TextField } from "@kolekto/ui";
import { useState, useTransition } from "react";
import { forgetMemberAction, submitContributionAction, type ContributionResult } from "./actions.ts";
import { FindYourself, type IdentifiedMember } from "./FindYourself.tsx";
import { payerDetailsAfterIdentification } from "./membership-id-flow.ts";
import { ProductCard } from "./ProductCard.tsx";
import { naira } from "../../../lib/collection-display.ts";
import { clampQuantity, quantityCeiling } from "../../../lib/fundraising.ts";
import { RichText } from "../../../lib/rich-text.tsx";

/** The running total under a basket. Display only — the server prices the order. */
function OrderTotal({ label, total, feesNote }: { label: string; total: string; feesNote: boolean }) {
  return (
    <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-[var(--color-ink)] px-4 py-3 text-[var(--color-on-ink)] shadow-[var(--shadow-lg)]">
      <span className="flex flex-col">
        <span className="text-sm font-semibold">{label}</span>
        <span className="text-xs text-[var(--color-on-ink-muted)]">
          {feesNote ? "Any fees are shown before you pay." : "Confirmed when you continue."}
        </span>
      </span>
      <Money value={total} size="lg" weight="extrabold" />
    </div>
  );
}

/**
 * What the typed amount reads as, or why it cannot be used — for display
 * only. Parsed by `fromNaira`, the one money parser (ADR 0003); the server
 * parses and checks it again before a payment starts.
 */
function readAmount(
  text: string,
  minAmount: string | null,
  maxAmount: string | null,
): { preview: string | null; problem: string | null } {
  if (text.trim() === "") return { preview: null, problem: null };
  try {
    const value = fromNaira(text);
    if (value <= 0n) return { preview: null, problem: "Enter an amount above zero." };
    if (minAmount && value < fromNaira(minAmount)) return { preview: null, problem: `The smallest amount is ${minAmount}.` };
    if (maxAmount && value > fromNaira(maxAmount)) return { preview: null, problem: `The largest amount is ${maxAmount}.` };
    return { preview: naira(value), problem: null };
  } catch {
    return { preview: null, problem: "Enter an amount in naira, for example 5000." };
  }
}

/**
 * The contributor's form. Three rules it follows, all of them product
 * decisions rather than implementation details:
 *
 *   · No account. Nothing here asks anyone to sign up, sign in, or remember a
 *     password. A contributor is a person with a link.
 *   · Contact details and collection questions are visibly separate sections,
 *     because they are different things (PRD 4.3).
 *   · The client never decides what anything costs. It shows prices and
 *     collects a choice; the server resolves the amount from the collection.
 */

interface PublicTier {
  id: string;
  name: string;
  description: string | null;
  price: string;
  /** Integer kobo as digits — only to show a running total. The server prices the order. */
  priceKobo: string;
  /** How many exist in all. `null` is unlimited. */
  quantityLimit: number | null;
  /** How many are left right now (app.get_public_collection_stock). `null` is unlimited. */
  remaining: number | null;
  /** Most of this option one order may take. `null` is unbounded. */
  perOrderLimit: number | null;
}

interface PublicItem {
  id: string;
  name: string;
  description: string | null;
  price: string;
  /** Integer kobo as digits — only to show a running total. The server prices the order. */
  priceKobo: string;
  quantityAvailable: number | null;
  /** How many are left right now. Shown so a contributor knows before choosing; the server decides what is allowed. */
  remaining: number | null;
  maxPerOrder: number | null;
  imageUrl: string | null;
}

/** A running total, for display only: integer kobo, never a float (ADR 0003). */
function basketTotal(lines: { priceKobo: string; quantity: number }[]): bigint {
  return lines.reduce((sum, line) => sum + BigInt(line.priceKobo) * BigInt(line.quantity), 0n);
}

interface PublicField {
  key: string;
  label: string;
  type: "text" | "number" | "single_select" | "date";
  options: string[] | null;
  required: boolean;
}

/** A member's own period on a recurring plan, in words (20261202100000). */
const PERIOD_STATE_LABEL: Record<string, string> = {
  due: "To pay",
  overdue: "Overdue",
  not_yet_due: "Not yet due — you can pay early",
  paid: "Paid",
  processing: "Payment in progress",
  review: "Payment being checked",
  exempt: "Exempt",
  waived: "Waived",
};

export function ContributeForm({
  communitySlug,
  collectionSlug,
  audienceMode,
  amountModel,
  allowMultipleTiers = false,
  collectAttendeeDetails = false,
  fixedAmount,
  minAmount,
  maxAmount,
  suggestedAmounts,
  tiers,
  items,
  fields,
  thankYouMessage,
  organiser,
  paymentEnabled = false,
  isFundraiser = false,
  allowAnonymous = false,
  showActivity = false,
  storefront = false,
}: {
  /** A catalogue page: the products fill the width and the checkout sits beside them on a wide screen. */
  storefront?: boolean;
  communitySlug: string;
  collectionSlug: string;
  /** A fundraiser: amounts are "donations", presets lead, and the giver may choose how they appear publicly. */
  isFundraiser?: boolean;
  /** The host lets givers stay anonymous on the public page. */
  allowAnonymous?: boolean;
  /** The page lists recent donations, so a giver should be told how they will appear. */
  showActivity?: boolean;
  /** `public` means anyone with the link. Anything else means a named list, and the contributor identifies first. */
  audienceMode: "all_members" | "groups" | "selected_members" | "public";
  amountModel: "fixed" | "open_amount" | "tiers" | "per_member" | "items";
  /** A ticketed event: several options may be chosen at once, each with its own quantity ("VIP × 2, Regular × 1") rather than picking exactly one (§17/§18). */
  allowMultipleTiers?: boolean;
  /** §18: ask for one name per ticket unit ordered, not only the buyer's. Only meaningful alongside `allowMultipleTiers`. */
  collectAttendeeDetails?: boolean;
  fixedAmount: string | null;
  minAmount: string | null;
  maxAmount: string | null;
  /** One-tap amounts, already chosen and formatted by the page ("₦5,000"). */
  suggestedAmounts: string[];
  tiers: PublicTier[];
  items: PublicItem[];
  fields: PublicField[];
  thankYouMessage: string | null;
  organiser: string;
  /**
   * Whether online checkout is available in this environment. Decided on
   * the server and threaded in, so the banner at the top of the form can
   * tell the contributor up front what will happen after Continue — pay
   * securely online, or wait to hear from the organiser. The client
   * cannot derive this; `payment` state only appears after the server
   * action responds.
   */
  paymentEnabled?: boolean;
}) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [tierId, setTierId] = useState("");
  // Ticketing only: tierId (above) selects a plain "choose one" collection's
  // single option; this holds a basket of several, each with its own
  // quantity, keyed by tier id — only every populated when `allowMultipleTiers`.
  const [tierQuantities, setTierQuantities] = useState<Record<string, number>>({});
  // One name per ticket unit, when the event asks for it — index-aligned to
  // "however many tickets are in the basket right now", not to any one tier.
  const [attendeeNames, setAttendeeNames] = useState<string[]>([]);
  // An item order is a basket: item id → quantity, for as many items as the
  // contributor wants. `itemId`/`quantity` remain for nothing but the legacy
  // single-line shape the resolver still accepts.
  const [itemQuantities, setItemQuantities] = useState<Record<string, number>>({});
  const [itemId] = useState("");
  const [quantity] = useState("1");
  const [amount, setAmount] = useState("");
  // Shown by name in the public donation list unless the giver opts out. Only
  // offered where the host allows it; the database refuses it elsewhere.
  const [anonymous, setAnonymous] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<ContributionResult["summary"] | null>(null);
  const [payment, setPayment] = useState<ContributionResult["payment"] | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const [member, setMember] = useState<IdentifiedMember | null>(null);
  // A recurring plan (20261202100000): the period this payment is for. The
  // member picks; by default the oldest one they still owe.
  const [periodKey, setPeriodKey] = useState<string | null>(null);
  const memberPeriods = member?.periods ?? null;
  const payablePeriods = memberPeriods?.filter((period) => period.payable) ?? [];
  const chosenPeriod = memberPeriods
    ? (payablePeriods.find((period) => period.cycleKey === periodKey) ?? payablePeriods[0] ?? null)
    : null;
  const [isPending, startTransition] = useTransition();
  // One key per checkout, so a double-click or a retry after a timeout resumes
  // the same payment attempt instead of starting a second one.
  const [checkoutKey, setCheckoutKey] = useState(() => crypto.randomUUID());

  const isManaged = audienceMode !== "public";

  // How many ticket units are in the basket right now — the number of
  // attendee-name fields to show, when the event asks for them.
  // Floored, so this always agrees with `attendeeSlots.length` below. A
  // fractional quantity is refused by the server either way; it just must not
  // make the form ask for half an attendee.
  const ticketQuantityTotal = Object.values(tierQuantities).reduce((sum, qty) => {
    const parsed = Number(qty);
    return sum + (Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 0);
  }, 0);

  /** How many distinct items are in the basket — not how many units. */
  const orderedItemCount = Object.keys(itemQuantities).length;
  /** How many units, across every item in the basket. */
  const orderedUnits = Object.values(itemQuantities).reduce((sum, qty) => sum + qty, 0);
  const { preview: amountPreview, problem: amountProblem } =
    amountModel === "open_amount" ? readAmount(amount, minAmount, maxAmount) : { preview: null, problem: null };

  /**
   * One label per ticket unit, named after the ticket type it belongs to —
   * "VIP — attendee 1", "VIP — attendee 2", "Regular — attendee 1" — rather
   * than an undifferentiated "Ticket 3". Built in the same order the basket
   * is submitted in, so the nth name belongs to the nth ticket the server
   * resolves.
   */
  const attendeeSlots = Object.entries(tierQuantities).flatMap(([id, qty]) => {
    const parsed = Number(qty);
    if (!Number.isFinite(parsed) || parsed < 1) return [];
    const name = tiers.find((tier) => tier.id === id)?.name ?? "Ticket";
    return Array.from({ length: Math.floor(parsed) }, (_, index) => `${name} — attendee ${index + 1}`);
  });

  // A managed collection asks named people, so it asks who is here first.
  // Nothing about amounts, questions or contact details appears until the
  // contributor has said "yes, this is me".
  if (isManaged && !member && !done) {
    return (
      <>
        {/* M10: why the contributor is back here after pressing Pay (generic wording only). */}
        {error && <Banner tone="danger">{error}</Banner>}
        <FindYourself
          communitySlug={communitySlug}
          collectionSlug={collectionSlug}
          organiser={organiser}
          onIdentified={(identified) => {
            setError(null);
            setMember(identified);
            // Only the name. Email and phone are the payer's own and start empty:
            // the member's stored contact details are never sent to this page.
            const payer = payerDetailsAfterIdentification(identified);
            setFullName(payer.fullName);
            setEmail(payer.email);
            setPhone(payer.phone);
          }}
        />
      </>
    );
  }

  if (!isManaged && amountModel === "per_member") {
    return (
      <Banner tone="info">
        This collection is for a named list of members, each with their own amount. {organiser} will send you your own
        payment link.
      </Banner>
    );
  }

  /** Back to the form. The order may change, so the next Pay starts a new checkout. */
  function editOrder(): void {
    setDone(null);
    setPayment(null);
    setCheckoutKey(crypto.randomUUID());
  }

  if (done) {
    return (
      <div className="k-rise flex flex-col gap-5">
        <h2 className="text-[22px] font-extrabold leading-7 tracking-[-0.03em] text-[var(--color-text)]">{payment ? `Review and pay, ${done.contributorName}` : `Your details are checked, ${done.contributorName}`}</h2>

        <dl className="divide-y divide-dashed divide-[var(--color-border)]">
          {done.memberName && (
            <div className="flex justify-between gap-3 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">Contributing as</dt>
              <dd className="font-medium text-[var(--color-text)]">
                {done.memberName}
                {done.memberCode && (
                  <span className="block text-xs font-normal text-[var(--color-text-muted)]">{done.memberCode}</span>
                )}
              </dd>
            </div>
          )}
          {done.cycleLabel && (
            <div className="flex justify-between gap-3 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">For the period</dt>
              <dd className="font-medium text-[var(--color-text)]">{done.cycleLabel}</dd>
            </div>
          )}
          {done.tierName && (
            <div className="flex justify-between gap-3 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">You chose</dt>
              <dd className="font-medium text-[var(--color-text)]">{done.tierName}</dd>
            </div>
          )}
          {done.tierLines && (
            <div className="flex flex-col gap-1 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">You chose</dt>
              {done.tierLines.map((line) => (
                <dd key={line.name} className="flex justify-between gap-3 font-medium text-[var(--color-text)]">
                  <span>
                    {line.quantity} × {line.name}
                  </span>
                  <span>{line.amount}</span>
                </dd>
              ))}
            </div>
          )}
          {done.itemName && (
            <div className="flex justify-between gap-3 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">You ordered</dt>
              <dd className="font-medium text-[var(--color-text)]">
                {done.quantity && done.quantity > 1 ? `${done.quantity} × ${done.itemName}` : done.itemName}
              </dd>
            </div>
          )}
          {done.itemLines && (
            <div className="flex flex-col gap-1 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">You ordered</dt>
              {done.itemLines.map((line) => (
                <dd key={line.name} className="flex justify-between gap-3 font-medium text-[var(--color-text)]">
                  <span>
                    {line.quantity} × {line.name}
                  </span>
                  <span>{line.amount}</span>
                </dd>
              ))}
            </div>
          )}
          <div className="flex justify-between gap-3 py-2 text-sm">
            <dt className="text-[var(--color-text-muted)]">Amount</dt>
            <dd className="font-medium text-[var(--color-text)]">{done.amount}</dd>
          </div>
          {done.attendees && done.attendees.length > 0 && (
            <div className="flex flex-col gap-1 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">Attendees</dt>
              <dd className="font-medium text-[var(--color-text)]">{done.attendees.join(", ")}</dd>
            </div>
          )}
        </dl>

        {/* Fee review (D-28). Every figure comes from the server, frozen on the
            payment attempt when it was created (D-16); the form only shows them. */}
        {payment && (
          <dl className="divide-y divide-dashed divide-[var(--color-border-strong)] rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] px-4">
            <div className="flex justify-between gap-3 py-2 text-sm">
              <dt className="text-[var(--color-text-muted)]">Contribution</dt>
              <dd className="font-medium text-[var(--color-text)]">{payment.fees.contribution}</dd>
            </div>
            {payment.feesAddedToTotal && (
              <>
                <div className="flex justify-between gap-3 py-2 text-sm">
                  <dt className="text-[var(--color-text-muted)]">Processing fee</dt>
                  <dd className="font-medium text-[var(--color-text)]">{payment.fees.gatewayFee}</dd>
                </div>
                <div className="flex justify-between gap-3 py-2 text-sm">
                  <dt className="text-[var(--color-text-muted)]">Kolekto fee</dt>
                  <dd className="font-medium text-[var(--color-text)]">{payment.fees.platformFee}</dd>
                </div>
              </>
            )}
            <div className="flex items-end justify-between gap-3 py-3 text-sm">
              <dt className="pb-1 font-bold text-[var(--color-text)]">Total to pay</dt>
              <dd className="text-[var(--color-primary-strong)]">
                <Money value={payment.fees.totalPayable} size="lg" weight="extrabold" />
              </dd>
            </div>
            {!payment.feesAddedToTotal && (
              <p className="py-2 text-xs text-[var(--color-text-muted)]">{organiser} covers the payment fees.</p>
            )}
          </dl>
        )}

        {thankYouMessage && <p className="text-sm text-[var(--color-text-muted)]">{thankYouMessage}</p>}

        {payment ? (
          <div className="flex flex-col gap-2">
            <Button
              size="lg"
              disabled={redirecting}
              onClick={() => {
                setRedirecting(true);
                window.location.assign(payment.checkoutUrl);
              }}
            >
              {redirecting ? "Opening checkout…" : `Pay ${payment.fees.totalPayable}`}
            </Button>
            <Button variant="secondary" disabled={redirecting} onClick={editOrder}>
              Edit
            </Button>
          </div>
        ) : (
          <Button variant="secondary" onClick={editOrder}>
            Back to the form
          </Button>
        )}
      </div>
    );
  }

  function submit(): void {
    setError(null);
    if (amountProblem) {
      setError(amountProblem);
      return;
    }
    if (memberPeriods && !chosenPeriod) {
      setError("There is nothing for you to pay right now — every period is paid, in progress or exempt.");
      return;
    }
    startTransition(async () => {
      const result = await submitContributionAction(communitySlug, collectionSlug, {
        fullName,
        email,
        phone,
        tierId,
        ...(allowMultipleTiers
          ? {
              tierSelections: Object.entries(tierQuantities)
                .filter(([, qty]) => qty >= 1)
                .map(([id, qty]) => ({ tierId: id, quantity: String(qty) })),
            }
          : {}),
        ...(collectAttendeeDetails && ticketQuantityTotal > 0
          ? { attendeeNames: attendeeNames.slice(0, ticketQuantityTotal) }
          : {}),
        amount,
        itemId,
        quantity,
        ...(orderedItemCount > 0
          ? {
              itemSelections: Object.entries(itemQuantities)
                .filter(([, qty]) => qty >= 1)
                .map(([id, qty]) => ({ itemId: id, quantity: String(qty) })),
            }
          : {}),
        answers,
        checkoutKey,
        ...(isFundraiser ? { anonymous: allowAnonymous && anonymous } : {}),
        ...(chosenPeriod ? { cycleKey: chosenPeriod.cycleKey } : {}),
      });
      if (result.restartCheckout) setCheckoutKey(crypto.randomUUID());
      // M10: the server cleared both identification cookies; back to the
      // membership ID step, as "Not you?" does.
      if (result.reidentify) {
        setMember(null);
        setFullName("");
      }
      if (result.error) setError(result.error);
      else if (result.summary) {
        setDone(result.summary);
        setPayment(result.payment ?? null);
      }
    });
  }

  // The catalogue. Beside the checkout on a wide storefront page; in line otherwise.
  const catalog = (
    <>
        {amountModel === "items" && (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">What are you ordering?</legend>
            <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
              {items.map((item) => {
                const ceiling = quantityCeiling(item.maxPerOrder, item.remaining ?? item.quantityAvailable);
                const chosen = itemQuantities[item.id] ?? null;
                return (
                  <ProductCard
                    key={item.id}
                    name={item.name}
                    description={item.description}
                    price={item.price}
                    imageUrl={item.imageUrl}
                    showImageSlot
                    remaining={item.remaining ?? item.quantityAvailable}
                    perOrderLimit={item.maxPerOrder}
                    ceiling={ceiling}
                    quantity={chosen}
                    subtotal={chosen ? naira(BigInt(item.priceKobo) * BigInt(chosen)) : null}
                    addLabel="Add to order"
                    onAdd={() => setItemQuantities((current) => ({ ...current, [item.id]: 1 }))}
                    onQuantityChange={(next) =>
                      setItemQuantities((current) => ({ ...current, [item.id]: clampQuantity(next, 1, Math.max(1, ceiling)) }))
                    }
                    onRemove={() =>
                      setItemQuantities((current) => {
                        const next = { ...current };
                        delete next[item.id];
                        return next;
                      })
                    }
                  />
                );
              })}
            </div>
  
            {orderedItemCount > 0 && (
              <OrderTotal
                label={`${orderedUnits} item${orderedUnits === 1 ? "" : "s"} in your order`}
                total={naira(
                  basketTotal(
                    items
                      .filter((item) => (itemQuantities[item.id] ?? 0) > 0)
                      .map((item) => ({ priceKobo: item.priceKobo, quantity: itemQuantities[item.id]! })),
                  ),
                )}
                feesNote={paymentEnabled}
              />
            )}
          </fieldset>
        )}
  
    </>
  );

  return (
    <form
      className={
        storefront
          ? "grid gap-6 @4xl:grid-cols-[minmax(0,1fr)_360px] @4xl:items-start"
          : "flex flex-col gap-6"
      }
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {storefront && <div className="min-w-0">{catalog}</div>}
      <div className={storefront ? "flex min-w-0 flex-col gap-6 @4xl:sticky @4xl:top-6" : "contents"}>
      {amountModel === "tiers" && !allowMultipleTiers && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">What are you paying for?</legend>
          {tiers.map((tier) => (
            <label
              key={tier.id}
              className={
                tierId === tier.id
                  ? "relative flex cursor-pointer items-start gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] transition-colors duration-[var(--duration-fast)] border-2 border-[var(--color-primary)] bg-[var(--color-success-bg)] p-[14px]"
                  : "relative flex cursor-pointer items-start gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface)] transition-colors duration-[var(--duration-fast)] border border-[var(--color-border)] p-[15px] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)]"
              }
            >
              <input
                type="radio"
                name="tier"
                value={tier.id}
                checked={tierId === tier.id}
                onChange={() => setTierId(tier.id)}
                className="mt-1 h-5 w-5 shrink-0"
              />
              <span className="flex flex-1 flex-col">
                <span className="flex items-center justify-between gap-3">
                  <span className="font-bold text-[var(--color-text)]">{tier.name}</span>
                  <span className="shrink-0 text-[15px] font-extrabold tabular-nums text-[var(--color-primary-strong)]">{tier.price}</span>
                </span>
                <RichText compact source={tier.description} className="text-sm text-[var(--color-text-muted)]" />
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {/* Ticketing (§17/§18): several ticket types may be chosen, each with
          its own quantity — "VIP × 2, Regular × 1" — rather than picking
          exactly one. The server sums and enforces every limit; this only
          collects the choice. */}
      {amountModel === "tiers" && allowMultipleTiers && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">Which tickets?</legend>
          <div className="flex flex-col gap-3">
            {tiers.map((tier) => {
              const ceiling = quantityCeiling(tier.perOrderLimit, tier.remaining ?? tier.quantityLimit);
              const chosen = tierQuantities[tier.id] ?? null;
              return (
                <ProductCard
                  key={tier.id}
                  name={tier.name}
                  description={tier.description}
                  price={tier.price}
                  imageUrl={null}
                  showImageSlot={false}
                  remaining={tier.remaining ?? tier.quantityLimit}
                  perOrderLimit={tier.perOrderLimit}
                  ceiling={ceiling}
                  quantity={chosen}
                  subtotal={chosen ? naira(BigInt(tier.priceKobo) * BigInt(chosen)) : null}
                  unit="ticket"
                  onAdd={() => setTierQuantities((current) => ({ ...current, [tier.id]: 1 }))}
                  onQuantityChange={(next) =>
                    setTierQuantities((current) => ({ ...current, [tier.id]: clampQuantity(next, 1, Math.max(1, ceiling)) }))
                  }
                  onRemove={() =>
                    setTierQuantities((current) => {
                      const next = { ...current };
                      delete next[tier.id];
                      return next;
                    })
                  }
                />
              );
            })}
          </div>
          {ticketQuantityTotal > 0 && (
            <OrderTotal
              label={`${ticketQuantityTotal} ticket${ticketQuantityTotal === 1 ? "" : "s"}`}
              total={naira(
                basketTotal(
                  tiers
                    .filter((tier) => (tierQuantities[tier.id] ?? 0) > 0)
                    .map((tier) => ({ priceKobo: tier.priceKobo, quantity: tierQuantities[tier.id]! })),
                ),
              )}
              feesNote={paymentEnabled}
            />
          )}
        </fieldset>
      )}

      {amountModel === "tiers" && allowMultipleTiers && collectAttendeeDetails && ticketQuantityTotal > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">
            Who is each ticket for?
          </legend>
          <p className="text-xs text-[var(--color-text-muted)]">
            One name per ticket — {ticketQuantityTotal} in this order.
          </p>
          {attendeeSlots.map((slot, index) => (
            <TextField
              key={index}
              label={slot}
              value={attendeeNames[index] ?? ""}
              required
              onChange={(event) =>
                setAttendeeNames((current) => {
                  const next = [...current];
                  next[index] = event.target.value;
                  return next;
                })
              }
            />
          ))}
        </fieldset>
      )}

      {member && (
        <section className="flex flex-col gap-3 rounded-[var(--radius-lg)] bg-[var(--color-surface-sunken)] p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
                Contributing as
              </p>
              <p className="text-base font-semibold text-[var(--color-text)]">{member.fullName}</p>
              {member.memberCode && (
                <p className="text-xs text-[var(--color-text-muted)]">{member.memberCode}</p>
              )}
            </div>
            <button
              type="button"
              className="text-xs font-medium text-[var(--color-primary)] hover:underline"
              onClick={() =>
                startTransition(async () => {
                  await forgetMemberAction();
                  setMember(null);
                  setFullName("");
                })
              }
            >
              Not you?
            </button>
          </div>

          {member.cycleLabel && !memberPeriods && (
            <p className="text-sm text-[var(--color-text-muted)]">For the period {member.cycleLabel}</p>
          )}

          {/* M7.6 part N. A reference only does its job if the person holding
              it knows it: this is what they read out when they ring up about
              their money, and what the organiser searches for at the door.
              It is not their member ID, which follows them across every
              collection this community ever runs. */}
          {member.reference && (
            <div className="rounded-[var(--radius-md)] border-2 border-dashed border-[var(--color-border-strong)] bg-[var(--color-surface)] px-4 py-3">
              <p className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">
                Your reference for this collection
              </p>
              <p className="font-mono text-xl font-semibold tracking-[0.06em] text-[var(--color-text)]">{member.reference}</p>
              <p className="text-xs text-[var(--color-text-muted)]">
                Quote this if you need to ask {organiser} about your contribution.
              </p>
            </div>
          )}

          {/* What the community expects of this member, read from their own
              obligation. `paid` is not a state anything here can produce: only
              a verified payment will ever set it. */}
          {memberPeriods ? (
            memberPeriods.length === 0 ? (
              <p className="text-sm text-[var(--color-text-muted)]">
                Nothing has been asked of you yet. Each period is asked for when it opens.
              </p>
            ) : (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-semibold text-[var(--color-text)]">Which period are you paying for?</legend>
                {memberPeriods.map((period) => {
                  const chosen = chosenPeriod?.cycleKey === period.cycleKey;
                  return (
                    <label
                      key={period.cycleKey}
                      className={
                        !period.payable
                          ? "flex items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 opacity-70"
                          : chosen
                            ? "flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border-2 border-[var(--color-primary)] bg-[var(--color-success-bg)] p-3"
                            : "flex cursor-pointer items-start gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 hover:border-[var(--color-border-strong)]"
                      }
                    >
                      <input
                        type="radio"
                        name="period"
                        className="mt-1 h-4 w-4"
                        disabled={!period.payable}
                        checked={chosen}
                        onChange={() => {
                          setPeriodKey(period.cycleKey);
                          // A different period is a different order.
                          setCheckoutKey(crypto.randomUUID());
                        }}
                      />
                      <span className="flex flex-1 flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-col">
                          <span className="text-sm font-semibold text-[var(--color-text)]">{period.label}</span>
                          <span className="text-xs text-[var(--color-text-muted)]">Due {period.dueOn}</span>
                        </span>
                        <span className="flex flex-col items-end">
                          <span className="text-sm font-bold tabular-nums text-[var(--color-text)]">{period.amount}</span>
                          <span
                            className={
                              period.state === "overdue"
                                ? "text-xs font-semibold text-[var(--color-danger-text)]"
                                : "text-xs text-[var(--color-text-muted)]"
                            }
                          >
                            {PERIOD_STATE_LABEL[period.state] ?? "Not available"}
                          </span>
                        </span>
                      </span>
                    </label>
                  );
                })}
                <p className="text-xs text-[var(--color-text-muted)]">
                  Each payment settles one period. Paying one does not settle the others.
                </p>
              </fieldset>
            )
          ) : member.expectedAmount ? (
            <dl className="flex flex-col gap-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--color-text-muted)]">Expected</dt>
                <dd className="font-semibold text-[var(--color-text)]">{member.expectedAmount}</dd>
              </div>
              {member.waivedAmount && (
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--color-text-muted)]">Waived by {organiser}</dt>
                  <dd className="font-medium text-[var(--color-text)]">−{member.waivedAmount}</dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-[var(--color-text-muted)]">Status</dt>
                <dd className="font-medium text-[var(--color-text)]">
                  {member.obligationStatus === "exempt"
                    ? "Exempt — nothing to pay"
                    : member.obligationStatus === "paid"
                      ? "Paid"
                      : "Awaiting contribution"}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-[var(--color-text-muted)]">
              {organiser} has not recorded an amount against your name for this collection. You can still contribute.
            </p>
          )}
        </section>
      )}

      {/* A catalog, not a single choice (§6): an order may hold several items,
          each with its own quantity. The subtotals shown here are a
          convenience — the server re-derives every one of them from the
          collection's own prices before anything is owed. */}
      {!storefront && catalog}

      {amountModel === "open_amount" && (
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">
            {isFundraiser ? "Choose an amount" : "How much would you like to contribute?"}
          </legend>
          {suggestedAmounts.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {suggestedAmounts.map((suggestion) => {
                const digits = suggestion.replace(/[₦,]/g, "");
                const selected = amount.replace(/[₦,\s]/g, "") === digits;
                return (
                  <button
                    key={suggestion}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setAmount(digits)}
                    className={
                      selected
                        ? "h-12 rounded-[var(--radius-md)] border-2 border-[var(--color-primary)] bg-[var(--color-success-bg)] px-2 text-[15px] font-extrabold tabular-nums text-[var(--color-success-text)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                        : "h-12 rounded-[var(--radius-md)] border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-2 text-[15px] font-bold tabular-nums text-[var(--color-text)] transition-colors hover:border-[var(--color-primary)] hover:bg-[var(--color-success-bg)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                    }
                  >
                    {suggestion}
                  </button>
                );
              })}
            </div>
          )}
          <TextField
            label={suggestedAmounts.length > 0 ? "Or enter your own amount" : "Amount"}
            inputMode="decimal"
            placeholder="e.g. 5000"
            value={amount}
            required
            {...(amountProblem ? { error: amountProblem } : {})}
            hint={
              minAmount && maxAmount
                ? `Between ${minAmount} and ${maxAmount}.`
                : minAmount
                  ? `${minAmount} or more.`
                  : maxAmount
                    ? `Up to ${maxAmount}.`
                    : "Any amount, in naira."
            }
            onChange={(event) => setAmount(event.target.value)}
          />
          {amountPreview && !amountProblem && (
            <p className="flex items-center justify-between rounded-[var(--radius-lg)] bg-[var(--color-ink)] px-4 py-3 text-[var(--color-on-ink)]">
              <span className="text-sm font-semibold text-[var(--color-on-ink-muted)]">
                {isFundraiser ? "Your donation" : "Your contribution"}
              </span>
              <Money value={amountPreview} size="lg" weight="extrabold" />
            </p>
          )}
        </fieldset>
      )}

      {isFundraiser && (allowAnonymous || showActivity) && (
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">How your donation appears</legend>
          {allowAnonymous ? (
            <label className="flex cursor-pointer items-start gap-3 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-surface)] p-4 has-[:checked]:border-[var(--color-primary)] has-[:checked]:bg-[var(--color-success-bg)]">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0"
                checked={anonymous}
                onChange={(event) => setAnonymous(event.target.checked)}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-[15px] font-bold text-[var(--color-text)]">Donate anonymously</span>
                <span className="text-sm text-[var(--color-text-muted)]">
                  {showActivity
                    ? "Your amount still appears in recent donations, but your name is not shown publicly. "
                    : "Your name is not shown publicly. "}
                  {organiser} still sees it in their records.
                </span>
              </span>
            </label>
          ) : null}
          {showActivity && !anonymous && (
            <p className="text-xs text-[var(--color-text-muted)]">
              Recent donations on this page show your first name and last initial (for example, &ldquo;Ada O.&rdquo;) with
              your amount.
            </p>
          )}
        </fieldset>
      )}

      {/* The collection's headline amount, shown only when this contributor
          has no obligation of their own to show instead. */}
      {amountModel === "fixed" && fixedAmount && !member?.expectedAmount && !memberPeriods && (
        <div className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-[var(--color-ink)] px-5 py-4 text-[var(--color-on-ink)]">
          <p className="text-sm font-semibold text-[var(--color-on-ink-muted)]">Amount</p>
          <p>
            <Money value={fixedAmount} size="lg" weight="extrabold" />
          </p>
        </div>
      )}

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">Your details</legend>
        <TextField label="Full name" value={fullName} required onChange={(event) => setFullName(event.target.value)} />
        <TextField
          label="Email address"
          type="email"
          autoComplete="email"
          hint="Your receipt is sent here."
          value={email}
          required
          onChange={(event) => setEmail(event.target.value)}
        />
        <TextField
          label="Phone number"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="+2348012345678"
          hint="So the organiser can reach you about this payment."
          value={phone}
          required
          onChange={(event) => setPhone(event.target.value)}
        />
      </fieldset>

      {fields.length > 0 && (
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-3 text-[15px] font-extrabold tracking-[-0.01em] text-[var(--color-text)]">
            {organiser} also needs to know
          </legend>
          {fields.map((field) =>
            field.type === "single_select" ? (
              <SelectField
                key={field.key}
                label={field.label}
                required={field.required}
                value={answers[field.key] ?? ""}
                onChange={(event) => setAnswers((current) => ({ ...current, [field.key]: event.target.value }))}
              >
                <option value="">Choose one</option>
                {(field.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </SelectField>
            ) : (
              <TextField
                key={field.key}
                label={field.label}
                required={field.required}
                type={field.type === "date" ? "date" : "text"}
                inputMode={field.type === "number" ? "numeric" : undefined}
                value={answers[field.key] ?? ""}
                onChange={(event) => setAnswers((current) => ({ ...current, [field.key]: event.target.value }))}
              />
            ),
          )}
        </fieldset>
      )}

      {error && <Banner tone="danger">{error}</Banner>}

      {paymentEnabled ? (
        <Banner tone="info">
          Fill in your details and you&apos;ll be able to review your total and pay securely online.
        </Banner>
      ) : (
        <Banner tone="info">
          Online payment isn&apos;t available for this collection yet. You can fill in your details now — {organiser}{" "}
          will let you know how to pay.
        </Banner>
      )}

      <Button type="submit" size="lg" loading={isPending}>
        Continue
      </Button>
      </div>
    </form>
  );
}
