import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// 20261201100000: submitContributionAction
// - records a fundraiser giver's "show my name / stay anonymous" choice before
//   the checkout link is returned, refuses anonymity where the host does not
//   allow it, and never hands back a link when the choice cannot be recorded;
// - prices an item order against the live remaining stock, not the configured
//   stock, so an order the shelf can no longer cover is refused with a clear
//   message before any payment starts.

const COMMUNITY_SLUG = "test-community";
const COLLECTION_SLUG = "test-collection";
const COLLECTION_ID = "c0000000-0000-4000-8000-000000000001";
const ITEM_ID = "d0000000-0000-4000-8000-000000000001";
const CHECKOUT_KEY = "6f1c2b9e-1a2b-4c3d-8e4f-5a6b7c8d9e0f";
const REFERENCE = "KLK-TEST-REF";

// ── Mock state ─────────────────────────────────────────────────────────────

let category = "fundraiser";
let amountModel = "open_amount";
let allowAnonymous = true;
let stockRows: { tier_id: string | null; item_id: string | null; remaining: number }[] = [];
let checkoutCalls: Record<string, unknown>[] = [];
let displayChoices: { reference: string; anonymous: boolean }[] = [];
let displayChoiceError: Error | null = null;
let progressReads = 0;
/** When set, startCheckout answers this instead of a checkout link. */
let checkoutOverride: Record<string, unknown> | null = null;

class FakeDatabaseError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

vi.mock("@kolekto/db", () => ({
  DatabaseError: FakeDatabaseError,
  getPublicCollection: async () => ({
    collection_id: COLLECTION_ID,
    status: "active",
    audience_mode: "public",
    amount_model: amountModel,
    fixed_amount_kobo: null,
    min_amount_kobo: amountModel === "open_amount" ? "10000" : null,
    max_amount_kobo: null,
    category,
    fee_mode: "community_absorbs",
    collect_attendee_details: false,
  }),
  getCollectionMemberContext: async () => null,
  getPublicCollectionFields: async () => [],
  getPublicCollectionTiers: async () => [],
  getPublicCollectionItems: async () => [
    { item_id: ITEM_ID, name: "Shirt", price_kobo: "500000", quantity_available: 5, max_per_order: 4 },
  ],
  getPublicCollectionStock: async () => stockRows,
  getPublicCollectionProgress: async () => {
    progressReads += 1;
    return {
      raised_kobo: "0",
      contribution_count: 0,
      target_kobo: null,
      show_progress_bar: true,
      allow_anonymous: allowAnonymous,
      show_activity: true,
    };
  },
  setContributionDisplayChoice: async (_db: unknown, reference: string, anonymous: boolean) => {
    if (displayChoiceError) throw displayChoiceError;
    displayChoices.push({ reference, anonymous });
    return anonymous;
  },
}));

vi.mock("@kolekto/validation", () => ({
  buildContributorAnswersSchema: () => ({ safeParse: () => ({ success: true, data: {} }) }),
  contributorContactSchema: {
    safeParse: () => ({ success: true, data: { fullName: "Ada Bello", email: "payer@example.test", phone: "+2348000000000" } }),
  },
}));

vi.mock("@kolekto/payments", () => ({
  startCheckout: async (_ctx: unknown, input: Record<string, unknown>) => {
    checkoutCalls.push(input);
    if (checkoutOverride) return checkoutOverride;
    return {
      outcome: "ok",
      attemptId: "e0000000-0000-4000-8000-000000000001",
      reference: REFERENCE,
      checkoutUrl: "https://checkout.example.test/pay",
      fees: {
        bearer: "community",
        contribution: 500000n,
        platformFee: 2500n,
        gatewayFee: 7500n,
        totalFees: 10000n,
        totalPayable: 500000n,
        net: 490000n,
      },
    };
  },
}));

vi.mock("../../../lib/contributor-session.ts", () => ({
  clearContributorSession: async () => {},
  readContributorSession: async () => null,
}));

vi.mock("../../../lib/membership-pass-helpers.ts", () => ({
  startMembershipPass: async () => ({ valid: true }),
  loadMembershipPassSummary: async () => null,
  completeMembershipPass: async () => null,
  rejectMembershipPass: async () => {},
}));

vi.mock("../../../lib/membership-pass.ts", () => ({
  clearMembershipPass: async () => {},
  readMembershipPass: async () => null,
}));

vi.mock("../../../lib/payments/provider-factory.ts", () => ({
  getPaymentContext: () => ({ db: null, provider: { name: "fake" }, environment: "local", appOrigin: "http://localhost:3000" }),
  contributorCheckoutUrl: (_p: unknown, url: string) => url,
}));

const { submitContributionAction } = await import("./actions.ts");

function submit(extra: Record<string, unknown> = {}) {
  return submitContributionAction(COMMUNITY_SLUG, COLLECTION_SLUG, {
    fullName: "Ada Bello",
    email: "payer@example.test",
    phone: "+2348000000000",
    tierId: "",
    amount: "",
    answers: {},
    checkoutKey: CHECKOUT_KEY,
    ...extra,
  } as Parameters<typeof submitContributionAction>[2]);
}

beforeEach(() => {
  category = "fundraiser";
  amountModel = "open_amount";
  allowAnonymous = true;
  stockRows = [];
  checkoutCalls = [];
  displayChoices = [];
  displayChoiceError = null;
  progressReads = 0;
  checkoutOverride = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("submitContributionAction() — fundraiser anonymity", () => {
  it("records a named donation (anonymous = false) before returning the checkout link", async () => {
    const result = await submit({ amount: "5000" });
    expect(result.ok).toBe(true);
    expect(displayChoices).toEqual([{ reference: REFERENCE, anonymous: false }]);
  });

  it("records an anonymous donation where the host allows it", async () => {
    const result = await submit({ amount: "5000", anonymous: true });
    expect(result.ok).toBe(true);
    expect(displayChoices).toEqual([{ reference: REFERENCE, anonymous: true }]);
  });

  it("refuses anonymity before checkout when the host does not allow it", async () => {
    allowAnonymous = false;
    const result = await submit({ amount: "5000", anonymous: true });
    expect(result.error).toMatch(/does not accept anonymous donations/);
    expect(checkoutCalls).toHaveLength(0);
    expect(displayChoices).toHaveLength(0);
  });

  it("maps the database's ANONYMITY_NOT_ALLOWED (host changed it mid-checkout) and returns no link", async () => {
    displayChoiceError = new FakeDatabaseError("ANONYMITY_NOT_ALLOWED");
    const result = await submit({ amount: "5000", anonymous: true });
    expect(result.ok).toBeUndefined();
    expect(result.error).toMatch(/does not accept anonymous donations/);
    expect(JSON.stringify(result)).not.toContain("checkout.example.test");
  });

  it("returns no checkout link when the choice cannot be recorded", async () => {
    displayChoiceError = new Error("connection reset");
    const result = await submit({ amount: "5000" });
    expect(result.ok).toBeUndefined();
    expect(result.error).toMatch(/could not be prepared/);
    expect(JSON.stringify(result)).not.toContain("checkout.example.test");
  });

  it("ignores an anonymous flag on a collection that is not a fundraiser", async () => {
    category = "dues";
    const result = await submit({ amount: "5000", anonymous: true });
    expect(result.ok).toBe(true);
    expect(progressReads).toBe(0);
    expect(displayChoices).toHaveLength(0);
  });
});

describe("submitContributionAction() — live stock on an item order", () => {
  beforeEach(() => {
    category = "shop";
    amountModel = "items";
  });

  it("refuses an order larger than what is left now, before any payment starts", async () => {
    stockRows = [{ tier_id: null, item_id: ITEM_ID, remaining: 2 }];
    const result = await submit({ itemSelections: [{ itemId: ITEM_ID, quantity: "3" }] });
    expect(result.ok).toBeUndefined();
    expect(result.error).toBeTruthy();
    expect(checkoutCalls).toHaveLength(0);
  });

  it("accepts an order the remaining stock covers, priced by the server", async () => {
    stockRows = [{ tier_id: null, item_id: ITEM_ID, remaining: 2 }];
    const result = await submit({ itemSelections: [{ itemId: ITEM_ID, quantity: "2" }] });
    expect(result.ok).toBe(true);
    expect(checkoutCalls).toHaveLength(1);
    const resolved = checkoutCalls[0]!.resolved as { amountKobo: bigint };
    expect(resolved.amountKobo).toBe(1000000n);
  });

  it("refuses a sold-out item", async () => {
    stockRows = [{ tier_id: null, item_id: ITEM_ID, remaining: 0 }];
    const result = await submit({ itemSelections: [{ itemId: ITEM_ID, quantity: "1" }] });
    expect(result.ok).toBeUndefined();
    expect(checkoutCalls).toHaveLength(0);
  });

  it.each(["0", "-1", "2.5", "abc"])("refuses a quantity of %s", async (quantity) => {
    stockRows = [{ tier_id: null, item_id: ITEM_ID, remaining: 5 }];
    const result = await submit({ itemSelections: [{ itemId: ITEM_ID, quantity }] });
    expect(result.ok).toBeUndefined();
    expect(checkoutCalls).toHaveLength(0);
  });
});

describe("submitContributionAction() — the provider refuses to start the payment", () => {
  it("names the email address when Paystack refused it", async () => {
    checkoutOverride = { outcome: "provider_refused", reason: "invalid_email" };
    const result = await submit({ amount: "5000" });
    expect(result.error).toMatch(/Paystack could not accept this email address/);
    expect(result.restartCheckout).toBe(true);
  });

  it("keeps the generic message for any other refusal", async () => {
    checkoutOverride = { outcome: "provider_refused" };
    const result = await submit({ amount: "5000" });
    expect(result.error).toBe("The payment could not be started. Please try again.");
    expect(result.restartCheckout).toBe(true);
  });
});
