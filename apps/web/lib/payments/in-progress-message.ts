/**
 * in-progress-message.ts — what a member is told when an earlier payment still
 * holds this payment (PAYMENT_IN_PROGRESS) after Paystack was asked about it
 * (20261204100000), or is parked for review.
 *
 * Every time named here comes from the earlier attempt's own row, shown in
 * Lagos time — never a guess:
 *   · inside its hold (payment_limits.hold_minutes, 30 min) the member may
 *     still be on the payment page in another tab: "try again after" the hold
 *     end (hold_expires_at);
 *   · past the hold, Paystack still says "pending": the payment may still go
 *     through, so it is kept until its check window ends (check_until, 24 h);
 *     the member is told not to pay again and when it will be released;
 *   · Paystack could not be asked just now: nothing is known, so no time is
 *     promised.
 * A payment parked for review is NOT "received": it has not been confirmed or
 * applied (session 80).
 */

const LAGOS_TIME = new Intl.DateTimeFormat("en-NG", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Africa/Lagos",
});

const LAGOS_DAY_AND_TIME = new Intl.DateTimeFormat("en-NG", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Africa/Lagos",
});

export interface EarlierPaymentHold {
  /** Hold end of an earlier checkout that may still be open (null when none). */
  heldUntil: Date | null;
  /** Check-window end of an earlier payment Paystack still reports as pending (null when none). */
  pendingUntil?: Date | null;
}

export function paymentInProgressMessage(hold: EarlierPaymentHold, now: Date = new Date()): string {
  if (hold.heldUntil && hold.heldUntil.getTime() > now.getTime()) {
    return (
      "You started a payment for this a short while ago and it is still open. " +
      `Finish it on the payment page, or if you closed that page, try again after ${LAGOS_TIME.format(hold.heldUntil)}.`
    );
  }
  if (hold.pendingUntil && hold.pendingUntil.getTime() > now.getTime()) {
    return (
      "Paystack is still confirming an earlier payment of yours for this. Please don't pay again yet: " +
      "if it goes through, we will email you a receipt. If it is not confirmed by " +
      `${LAGOS_DAY_AND_TIME.format(hold.pendingUntil)} (Lagos time), it will be closed and you can pay again.`
    );
  }
  return (
    "We could not confirm what happened to an earlier payment of yours for this just now. " +
    "Please don't pay again yet. Try again shortly; if this keeps happening, contact the organiser."
  );
}

/** An earlier payment is parked for review: not confirmed, not applied, and not to be paid twice. */
export const PAYMENT_UNDER_REVIEW_MESSAGE =
  "An earlier payment of yours for this needs to be verified before it can be applied. " +
  "Please don't make another payment yet. Kolekto is looking into it and will email you once it is resolved.";
