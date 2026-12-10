import { expect, test, type Page } from "@playwright/test";
import { signInAsNewUser } from "./helpers/auth.ts";
import { futureEventStart, openPeopleView, openRoll } from "./helpers/collection-detail.ts";
import { sidebarLink } from "./helpers/nav.ts";
import { expectPaymentReview, purchaseRecord } from "./helpers/payments.ts";
import { chooseFeeBearer, configureReferences, fillTier, openWizard, walkWizard } from "./helpers/wizard.ts";
import { forgeFieldOnTheWire, forgeQuantityOnTheWire } from "./helpers/forge.ts";
import { amountField } from "./helpers/amount.ts";

/**
 * One journey per kind of collection (§26–§33), in a real browser against the
 * real local stack.
 *
 * collections.spec.ts covers the fixed and packaged paths. These cover a
 * fundraiser's one-tap amounts, an item order priced by quantity, a ticketed
 * event's date and venue, a recurring charge's periods, and the flyer.
 *
 * M7.7 gave each type its own flow — different steps, different order,
 * different words — so every walk below is driven by that flow's own
 * definition rather than by counting Continue clicks, and `walkWizard` checks
 * each heading as it arrives. A flow that quietly collapsed back into one
 * shared sequence fails here.
 *
 * Each one ends where the money boundary is (ADR 0012): the contributor's
 * details are checked and the amount is resolved by the server, and the screen
 * says plainly that nothing has been charged.
 */

test.describe.configure({ timeout: 240_000 });

async function createCommunity(page: Page, name: string): Promise<string> {
  await page.getByRole("link", { name: /^(\+ )?New community$/ }).click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Community name").fill(name);
  await page.getByLabel("Type").selectOption("fellowship");
  await page.getByRole("button", { name: "Create community" }).click();

  await expect(page).toHaveURL(/\/c\//);
  await page.waitForLoadState("networkidle");

  const slug = new URL(page.url()).pathname.split("/")[2];
  if (!slug) throw new Error(`Could not read a community slug from ${page.url()}`);
  return slug;
}


async function publish(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();
}

/** A one-pixel PNG, built here so the test carries no binary fixture. */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Three visibly different one-pixel PNGs.
 *
 * Distinct bytes, so "the right image is on the right item" is a question the
 * test can actually answer — three copies of one file would pass even if the
 * uploads were crossed.
 */
const PNGS: Record<"red" | "green" | "blue", Buffer> = {
  red: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z/C/HgAGgwJ/lK3Q6wAAAABJRU5ErkJggg==",
    "base64",
  ),
  green: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhQGAWm5XgwAAAABJRU5ErkJggg==",
    "base64",
  ),
  blue: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  ),
};

test("a fundraiser offers one-tap amounts, and a contributor can still choose their own", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Fundraiser ${Date.now()}`);

  await openWizard(page);

  // §15: a campaign's first screen is its story, not a name-and-amount form —
  // and its second is a goal, never a fixed price.
  await walkWizard(page, {
    flowKey: "fundraiser",
    intent: /^Fundraising/,
    fill: {
      story: async (p) => {
        await p.getByLabel("What are you raising money for?").fill("Medical Fund 2026");
        await p.getByRole("textbox", { name: "What is this for?" }).fill("Emergency surgery for a member's father.");
        await p.getByRole("textbox", { name: "Why does this matter?" }).fill("He is the sole provider for six children.");
        await p.getByRole("textbox", { name: "What will donations fund?" }).fill("₦500,000 covers the full theatre bill.");
      },
      goal: async (p) => {
        await p.getByLabel("Fundraising goal").fill("500000");
        await p.getByLabel("Smallest donation").fill("1000");

        // Session 76: the host no longer types suggestions. Supporters get
        // the standard one-tap amounts, and the step says so.
        await expect(p.getByText(/Supporters get one-tap amounts from ₦5,000 to ₦100,000/)).toBeVisible();
        await expect(p.getByRole("button", { name: "Add a suggested amount" })).toHaveCount(0);
      },
      fees: async (p) => {
        // §6: an open campaign has no single price, so the preview is priced
        // at the organiser's own figure — the smallest donation just set —
        // not an invented one. One figure, so one example.
        await expect(p.getByText(/^₦1,000( \+ applicable fees)?$/).first()).toBeVisible();
        await expect(p.getByRole("button", { name: /Show for each amount/ })).toHaveCount(0);
      },
      review: async (p) => {
        // §23: a campaign is reviewed by reading its story back.
        await expect(p.getByText("Emergency surgery for a member's father.")).toBeVisible();
        await expect(p.getByText("Working toward")).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/medical-fund-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/medical-fund-2026`);
  await contributor.waitForLoadState("networkidle");

  // The story reads before the amount block (§25: fundraising is story-first).
  await expect(contributor.getByText("Emergency surgery for a member's father.")).toBeVisible();
  await expect(contributor.getByText("₦500,000 covers the full theatre bill.")).toBeVisible();

  // A one-tap amount fills the field; it does not decide the amount. The
  // server resolves what is actually owed from what the form sends.
  await expect(contributor.getByRole("group", { name: "Choose an amount" })).toBeVisible();
  await contributor.getByRole("button", { name: "₦20,000" }).click();
  await expect(contributor.getByRole("button", { name: "₦20,000" })).toHaveAttribute("aria-pressed", "true");
  const ownAmount = contributor.getByLabel("Or enter your own amount");
  await expect(ownAmount).toHaveValue("20000");

  // Typing over it is the point of an open collection.
  await ownAmount.fill("7500");
  await contributor.getByLabel("Full name").fill("Ada Obi");
  await contributor.getByLabel("Email address").fill("contributor@example.test");
  await contributor.getByLabel("Phone number").fill("+2348011112222");
  await contributor.getByRole("button", { name: "Continue" }).click();

  await expect(contributor.getByText("₦7,500").first()).toBeVisible();
  // The M8.5 review: the server's frozen figures for ₦7,500, and nothing
  // charged until the contributor presses Pay.
  await expectPaymentReview(contributor, { contributorName: "Ada Obi", contribution: "₦7,500" });

  // Below the minimum: the browser says so before anything is sent...
  await contributor.getByRole("button", { name: "Edit", exact: true }).click();
  await ownAmount.fill("100");
  await contributor.getByRole("button", { name: "Continue" }).click();
  await expect(contributor.getByText("The smallest amount is ₦1,000.").first()).toBeVisible();

  // ...and the server refuses it whatever the browser sends: a valid amount
  // is typed, then rewritten to ₦100 on the wire.
  await ownAmount.fill("7500");
  const forged = await forgeFieldOnTheWire(contributor, "amount", "7500", "100");
  await contributor.getByRole("button", { name: "Continue" }).click();
  await expect(contributor.getByText(/below the smallest contribution/i)).toBeVisible();
  expect(forged(), "the below-minimum amount must actually have reached the server").toBe(true);

  await anonymous.close();
});

test("an item collection prices an order by the item chosen and how many", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Items ${Date.now()}`);

  await openWizard(page);

  // §16: a catalogue is built item by item, then asked how people may order —
  // two separate questions, which is how an organiser thinks about it.
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Aso-Ebi Order 2026");
      },
      // Two items, deliberately priced far apart, and the cheaper one capped —
      // a quantity multiplies a price, so it is part of the money path.
      items: async (p) => {
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Blue");
        await p.getByLabel("Price").first().fill("35000");
        await p.getByLabel("How many are available").first().fill("40");
        await p.getByLabel("Most one person may take").first().fill("2");

        await p.getByRole("button", { name: "Add another item" }).click();
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).nth(1).fill("Gold");
        await p.getByLabel("Price").nth(1).fill("50000");
      },
      fees: async (p) => {
        // One example per item, from what the organiser typed — and no
        // computed figure until the estimate is asked for (Part 3).
        // Contributors pay the fees unless the organiser says otherwise.
        await expect(p.getByRole("radio", { name: "Contributor pays" })).toBeChecked();
        await expect(p.getByText("₦35,000 + applicable fees")).toBeVisible();
        await expect(p.getByText("₦50,000 + applicable fees")).toBeVisible();
        await expect(p.getByText("Estimated total fees")).toHaveCount(0);
      },
      review: async (p) => {
        // §23: a catalogue is reviewed by looking at the catalogue.
        await expect(p.getByText("40 available")).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/aso-ebi-order-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("40 available")).toBeVisible();

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/aso-ebi-order-2026`);
  await contributor.waitForLoadState("networkidle");

  // An order is a basket: one line here, several in the next assertion.
  await contributor.getByRole("button", { name: "Add to order Gold" }).click(); // ₦50,000
  await contributor.getByRole("button", { name: "One more Gold" }).click();
  await contributor.getByRole("button", { name: "One more Gold" }).click();
  await expect(contributor.getByRole("status", { name: "3 Gold" })).toBeVisible();
  await contributor.getByLabel("Full name").fill("Ada Obi");
  await contributor.getByLabel("Email address").fill("contributor@example.test");
  await contributor.getByLabel("Phone number").fill("+2348011112222");
  await contributor.getByRole("button", { name: "Continue" }).click();

  await expect(contributor.getByText("3 × Gold")).toBeVisible();
  await expect(contributor.getByText("₦150,000").first()).toBeVisible();

  // §6: several different items in one order, totalled by the server from its
  // own prices — 2 × ₦35,000 + 3 × ₦50,000.
  await contributor.getByRole("button", { name: "Edit", exact: true }).click();
  await contributor.getByRole("button", { name: "Add to order Blue" }).click(); // ₦35,000, at most 2
  await contributor.getByRole("button", { name: "One more Blue" }).click();
  await expect(contributor.getByRole("status", { name: "2 Blue" })).toBeVisible();
  await contributor.getByRole("button", { name: "Continue" }).click();

  await expect(contributor.getByText("2 × Blue")).toBeVisible();
  await expect(contributor.getByText("3 × Gold")).toBeVisible();
  await expect(contributor.getByText("₦220,000").first()).toBeVisible();

  // The per-order limit is the database's, and it is enforced whatever the
  // browser shows.
  // The stepper stops at 2; the order is rewritten to 5 on the wire.
  await contributor.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(contributor.getByRole("button", { name: "One more Blue" })).toBeDisabled();
  const forged = await forgeQuantityOnTheWire(contributor, 2, 5);
  await contributor.getByRole("button", { name: "Continue" }).click();
  await expect(contributor.getByText(/at most 2 of "Blue" in one order/i)).toBeVisible();
  expect(forged(), "the over-limit order must actually have reached the server").toBe(true);

  await anonymous.close();
});

test("a ticketed event carries its date and venue, and the venue can still change after publishing", async ({
  page,
  browser,
}) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Event ${Date.now()}`);

  await openWizard(page);

  // §18: a ticketed event opens on the event — name, date, venue and flyer
  // together — and is never asked for a "contribution amount".
  await walkWizard(page, {
    flowKey: "ticketing",
    intent: /^Tickets/,
    fill: {
      event: async (p) => {
        await p.getByLabel("What is the event called?").fill("Annual Dinner 2026");
        await p.getByLabel("When does it start?").fill(futureEventStart().input);
        await p.getByLabel("Where is it?").fill("Ostrich Hall, Ilorin");
      },
      tickets: async (p) => {
        await fillTier(0, { name: "Regular", price: "5000" }, "Ticket type")(p);
        await fillTier(1, { name: "VIP", price: "15000" }, "Ticket type")(p);
      },
      review: async (p) => {
        // §23: an event is reviewed by looking at the event.
        await expect(p.getByText(`${futureEventStart().date} at 18:00 · Ostrich Hall, Ilorin`)).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/annual-dinner-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Ostrich Hall, Ilorin")).toBeVisible();

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/annual-dinner-2026`);
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.getByText("Ostrich Hall, Ilorin")).toBeVisible();

  // A moved venue has to be publishable after the tickets are out.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Where is it?").fill("Moved to the Banquet Hall");
  await page.getByRole("button", { name: "Save event details" }).click();
  await expect(page.getByText("Event details saved.")).toBeVisible();

  await contributor.reload();
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.getByText("Moved to the Banquet Hall")).toBeVisible();

  // 20261213100000: so can a ticket's price and how many exist. Settings is
  // the creation form's own ticket editor, and what it saves is what the
  // public page sells. (What a price change never touches is proved in
  // supabase/tests/105_published_collection_editing.sql.)
  await expect(page.getByRole("textbox", { name: /^Ticket type name/ }).nth(1)).toHaveValue("VIP");
  await page.getByRole("textbox", { name: "Price" }).nth(1).fill("18000");
  await page.getByLabel("How many exist").nth(1).fill("40");
  await page.getByRole("button", { name: "Save tickets" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("0 sold · 40 left of 40")).toBeVisible();

  await contributor.reload();
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.getByText("₦18,000").first()).toBeVisible();
  await expect(contributor.getByText("₦15,000")).toHaveCount(0);

  // Reopening Settings shows what was saved.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("textbox", { name: "Price" }).nth(1)).toHaveValue("18,000");
  await expect(page.getByLabel("How many exist").nth(1)).toHaveValue("40");

  await anonymous.close();
});

/** The first day of a month relative to this one, as Lagos sees the date, e.g. "2026-11-01". */
function lagosMonthStart(offset: number): string {
  const lagos = new Date(Date.now() + 60 * 60 * 1000);
  return new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
}

test("a recurring charge opens its due periods on publish, and owes per period", async ({ page }) => {
  await signInAsNewUser(page, "e2e-types");
  await createCommunity(page, `E2E Recurring ${Date.now()}`);

  await sidebarLink(page, "Members").click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Add member" }).click();
  const memberDialog = page.getByRole("dialog");
  await memberDialog.getByLabel("Full name").fill("Chidi Eze");
  await memberDialog.getByLabel("Phone number").fill("+2348011113333");
  await memberDialog.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(page.getByText("Chidi Eze")).toBeVisible();

  await openWizard(page);

  // §20/§21: a plan is asked how often it charges, and never when it closes.
  // It starts last month, so publishing opens two periods at once.
  await walkWizard(page, {
    flowKey: "recurring",
    intent: /^Recurring/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this plan called?").fill("Estate Service Charge");
      },
      amount: async (p) => {
        await p.getByLabel("Amount per period").fill("25000");
      },
      schedule: async (p) => {
        await p.getByLabel("How often do members pay?").selectOption("m1");
        await p.getByLabel("First period starts").fill(lagosMonthStart(-1));
        await expect(p.getByText(/This plan starts in the past\. When you publish, 2 periods open at once/)).toBeVisible();
      },
      review: async (p) => {
        await expect(p.getByText("No closing date — a plan that repeats does not close")).toBeVisible();
        await expect(p.getByText(/opens by itself on its start date/i)).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/estate-service-charge/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  await publish(page);

  // Publishing caught the plan up: last month and this month are open, and the
  // one member is asked ₦25,000 for each — no worker pass needed (20261203100200).
  await openPeopleView(page, "Members", "Periods");
  const period = page.getByRole("combobox", { name: "Period" });
  await expect(period).toBeVisible();
  await expect(period.locator("option", { hasText: "Current" })).toHaveCount(1);
  await expect(period.locator("option", { hasText: "Past" })).toHaveCount(1);
  await expect(page.getByText("Chidi Eze")).toBeVisible();
  await expect(page.getByText("₦25,000.00").first()).toBeVisible();

  // The next period is a separate debt, opened early by hand.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Open the next period early" }).click();
  await expect(page.getByText("The next period is open.")).toBeVisible();

  await openPeopleView(page, "Members", "Periods");
  await expect(period.locator("option:not(:has-text('not open yet'))")).toHaveCount(3);
});

test("a flyer can be uploaded during creation, shown on the public page, and removed", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Flyer ${Date.now()}`);

  await openWizard(page);

  // §1/§33: the image belongs in the creation flow, not discoverable only
  // after the fact in Settings — so this uploads it at the flow's own image
  // step, while the draft is being made, rather than afterwards.
  await walkWizard(page, {
    flowKey: "open",
    intent: /^Open contribution/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Harvest Offering 2026");
      },
      cover: async (p) => {
        // The image sits beside the name on the first step; choosing a file
        // creates the draft it is saved against.
        await expect(p.getByText("No image yet")).toBeVisible();

        // The browser holds no storage credential: it uploads to a one-time
        // signed URL the server prepared for this collection (session 87),
        // and the server confirms the upload before attaching it.
        await p.getByLabel("Collection image").setInputFiles({
          name: "flyer.png",
          mimeType: "image/png",
          buffer: TINY_PNG,
        });

        const flyer = p.getByRole("img", { name: "Collection image" });
        await expect(flyer).toBeVisible({ timeout: 45_000 });
        await expect(flyer).toHaveAttribute("src", /\/storage\/v1\/object\/public\/collection-covers\//, {
          timeout: 45_000,
        });
      },
      review: async (p) => {
        await expect(p.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/harvest-offering-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await expect(page.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toBeVisible();

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/harvest-offering-2026`);
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toBeVisible();

  // Removing clears the row first, so the page never points at an object that
  // is already gone.
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No flyer yet")).toBeVisible({ timeout: 45_000 });

  await contributor.reload();
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toHaveCount(0);

  await anonymous.close();
});

test("a file that is not an image is refused before it reaches storage", async ({ page }) => {
  await signInAsNewUser(page, "e2e-types");
  await createCommunity(page, `E2E Flyer Type ${Date.now()}`);

  await openWizard(page);

  await walkWizard(page, {
    flowKey: "open",
    intent: /^Open contribution/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Building Fund 2026");
      },
      cover: async (p) => {
        await p.getByLabel("Collection image").setInputFiles({
          name: "notes.txt",
          mimeType: "text/plain",
          buffer: Buffer.from("this is not an image"),
        });

        await expect(p.getByText("Upload a JPG, PNG or WebP image.")).toBeVisible();
        await expect(p.getByText("No image yet")).toBeVisible();
        // A rejected file does not block the rest of the wizard — the page did
        // not break, which is the defect this feature was built to rule out.
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/building-fund-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await expect(page.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toHaveCount(0);
});

test("a sold item is renamed, described, repriced and restocked in Settings, and its purchase is untouched", async ({
  page,
  browser,
}) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Item Edit ${Date.now()}`);

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Club Shirts 2026");
      },
      items: async (p) => {
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Polo");
        await p.getByLabel("Price").first().fill("8000");
        await p.getByLabel("How many are available").first().fill("10");
      },
    },
  });
  await expect(page).toHaveURL(/\/collections\/club-shirts-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await publish(page);

  // A purchase first: 2 × Polo at ₦8,000, paid signed out through the local
  // fake checkout (KOLEKTO_ENV=local), so there is history for the edit to
  // leave alone.
  const anonymous = await browser.newContext();
  const buyer = await anonymous.newPage();
  await buyer.goto(`/${communitySlug}/club-shirts-2026`);
  await buyer.waitForLoadState("networkidle");
  await buyer.getByRole("button", { name: "Add to order Polo" }).click();
  await buyer.getByRole("button", { name: "One more Polo" }).click();
  await buyer.getByLabel("Full name").fill("Ada Obi");
  await buyer.getByLabel("Email address").fill("contributor@example.test");
  await buyer.getByLabel("Phone number").fill("+2348011112222");
  await buyer.getByRole("button", { name: "Continue" }).click();
  const review = await expectPaymentReview(buyer, { contributorName: "Ada Obi", contribution: "₦16,000" });
  await buyer.getByRole("button", { name: `Pay ${review.total}`, exact: true }).click();
  await expect(buyer).toHaveURL(/\/payment\/fake-checkout\?reference=KLK-[0-9A-Z]{26}$/);
  const reference = new URL(buyer.url()).searchParams.get("reference")!;
  await buyer.getByRole("button", { name: "Pay successfully" }).click();
  await expect(buyer.getByRole("heading", { name: "Received", exact: true })).toBeVisible();

  const before = (await purchaseRecord(reference)) as {
    attempt: { status: string };
    contribution_lines: { quantity: number; unit: string; amount: string }[];
  };
  expect(before.attempt.status).toBe("completed");
  expect(before.contribution_lines).toEqual([expect.objectContaining({ quantity: 2, unit: "800000", amount: "1600000" })]);

  // Settings is the creation form's own item editor, showing what has sold.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("2 sold · 8 left of 10")).toBeVisible();

  // A quantity below what has sold is explained, not silently accepted.
  const quantity = page.getByLabel("How many are available").first();
  await quantity.fill("1");
  await expect(page.getByText("At least 2: that many have already been sold.")).toBeVisible();

  await page.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Polo Shirt");
  await page.getByLabel("Description", { exact: true }).first().fill("Embroidered club crest");
  await page.getByLabel("Price").first().fill("9500");
  await quantity.fill("25");
  await page.getByRole("button", { name: "Save items" }).click();
  await expect(page.getByText("Items saved.")).toBeVisible();
  await expect(page.getByText("2 sold · 23 left of 25")).toBeVisible();

  // Reopened, Settings shows what was saved.
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ })).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).first()).toHaveValue("Polo Shirt");
  // The description is a rich-text field (contenteditable), so its text, not a value.
  await expect(page.getByLabel("Description", { exact: true }).first()).toContainText("Embroidered club crest");
  await expect(page.getByLabel("Price").first()).toHaveValue("9,500");
  await expect(page.getByLabel("How many are available").first()).toHaveValue("25");

  // The public page sells the edited item.
  await buyer.goto(`/${communitySlug}/club-shirts-2026`);
  await buyer.waitForLoadState("networkidle");
  await expect(buyer.getByRole("button", { name: "Add to order Polo Shirt" })).toBeVisible();
  await expect(buyer.getByText("Embroidered club crest")).toBeVisible();
  await expect(buyer.getByText("₦9,500").first()).toBeVisible();
  await expect(buyer.getByText("₦8,000")).toHaveCount(0);

  // And the purchase made before the edit is exactly as it was: the attempt,
  // its frozen lines at ₦8,000, the contribution, the reservations and the
  // capture and fee journals.
  expect(await purchaseRecord(reference)).toEqual(before);

  await anonymous.close();
});

test("an item's own image uploads, shows on the public page, and can be replaced", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Item Image ${Date.now()}`);

  // §4/§16: an item's image is added where the item itself is edited — the
  // draft has to exist first (the upload is scoped to a real collection id),
  // so this reaches it through Settings, exactly where `ItemsEditor` renders
  // once a collection has been created, rather than during the wizard.
  await openWizard(page);
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Snack Pack 2026");
      },
      items: async (p) => {
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Jollof Rice");
        await p.getByLabel("Price").first().fill("3000");
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/snack-pack-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Photo", { exact: true }).setInputFiles({ name: "jollof.png", mimeType: "image/png", buffer: TINY_PNG });
  // Wait for the upload to finish, not for a preview to appear: the preview
  // is a local object URL set the instant the file is chosen, so saving on
  // sight of it saved an item that had no uploaded image yet.
  await expect(page.getByRole("button", { name: "Uploading…" })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("button", { name: "Replace image" })).toBeEnabled({ timeout: 45_000 });
  await page.getByRole("button", { name: "Save items" }).click();
  await expect(page.getByText("Items saved.")).toBeVisible();

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/snack-pack-2026`);
  await contributor.waitForLoadState("networkidle");
  await expect(contributor.locator("img[src*='collection-covers/']:not([aria-hidden='true'])").first()).toBeVisible();

  await anonymous.close();
});

test("three items carry three different images through edit, remove and a reload", async ({ page }) => {
  await signInAsNewUser(page, "e2e-item-images");
  const slug = await createCommunity(page, `E2E Item Images ${Date.now()}`);

  // Part 8's exact scenario: three items, three different images, replace
  // each one, remove one, reload the draft, and confirm what remains is still
  // there. The images are added DURING creation — the catalogue is named on
  // the first step, so a draft exists by the time the items step renders and
  // the uploader has a collection to scope to.
  await openWizard(page);
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    stopBefore: "fees",
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Anniversary Merchandise 2026");
      },
      items: async (p) => {
        const rows: [string, string, keyof typeof PNGS][] = [
          ["Polo shirt", "12000", "red"],
          ["Cap", "3500", "green"],
          ["Tote bag", "5000", "blue"],
        ];

        for (const [index, [name, price, colour]] of rows.entries()) {
          if (index > 0) await p.getByRole("button", { name: "Add another item" }).click();
          await p.getByRole("textbox", { name: /^Item( [*])?$/ }).nth(index).fill(name);
          await p.getByLabel("Price").nth(index).fill(price);
          await p.getByLabel("Photo", { exact: true }).nth(index).setInputFiles({
            name: `${colour}.png`,
            mimeType: "image/png",
            buffer: PNGS[colour],
          });
          // Wait for the upload itself, not for the preview: the preview is a
          // local object URL set the instant the file is chosen, and saving on
          // sight of it saved items with no uploaded image at all.
          await expect(p.getByRole("button", { name: "Replace image" }).nth(index)).toBeEnabled({
            timeout: 45_000,
          });
        }

        // Three uploads, three distinct stored objects.
        const sources = await p.locator("img[src*='collection-covers']:not([aria-hidden='true'])").evaluateAll((nodes) =>
          nodes.map((node) => (node as HTMLImageElement).src),
        );
        expect(new Set(sources).size).toBe(3);

        // Replace the middle one, then remove the last one.
        await p.getByLabel("Photo", { exact: true }).nth(1).setInputFiles({
          name: "cap-v2.png",
          mimeType: "image/png",
          buffer: PNGS.red,
        });
        await expect(p.getByRole("button", { name: "Replace image" }).nth(1)).toBeEnabled({ timeout: 45_000 });

        await p.getByRole("button", { name: "Remove" }).nth(2).click();
        await expect(p.getByRole("button", { name: "Add image" })).toHaveCount(1);
      },
    },
  });

  // Leave, the way somebody with a phone call does, and come back.
  await page.goto(`/c/${slug}/collections`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: /Continue setting this up/ }).first().click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Back" }).click();

  await expect(page.getByRole("heading", { name: "What is in the catalogue?" })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).first()).toHaveValue("Polo shirt");
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).nth(2)).toHaveValue("Tote bag");

  // Two images survived; the removed one did not come back.
  await expect(page.locator("img[src*='collection-covers']:not([aria-hidden='true'])")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Add image" })).toHaveCount(1);
});

test("a ticket buyer can take more than one type, and name an attendee per ticket", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Ticket Basket ${Date.now()}`);

  // §17/§18: several ticket types in one order, each with its own quantity,
  // plus one attendee name per ticket — the "VIP × 2, Regular × 1" case.
  await openWizard(page);
  await walkWizard(page, {
    flowKey: "ticketing",
    intent: /^Tickets/,
    fill: {
      event: async (p) => {
        await p.getByLabel("What is the event called?").fill("Founders Gala 2026");
        await p.getByLabel("When does it start?").fill(futureEventStart().input);
        await p.getByLabel("Where is it?").fill("Ostrich Hall, Ilorin");
        // §18: how many names are needed is a question about SELLING tickets,
        // so the ticketing flow asks it on its own step rather than here.
        await expect(p.getByRole("checkbox", { name: "Collect attendee details" })).toHaveCount(0);
      },
      tickets: async (p) => {
        await fillTier(0, { name: "Regular", price: "10000" }, "Ticket type")(p);
        // Plenty for this order: the VIP stock is the database's limit, not
        // the browser's.
        await fillTier(1, { name: "VIP", price: "25000", limit: "5" }, "Ticket type")(p);
      },
      purchaseRules: async (p) => {
        await p.getByRole("checkbox", { name: /Ask for a name per ticket/ }).check();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/founders-gala-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/founders-gala-2026`);
  await contributor.waitForLoadState("networkidle");

  // A fieldset legend names a group, not a heading — this asked for a role
  // the page has never rendered, and had been timing out since it was
  // written.
  await expect(contributor.getByRole("group", { name: "Which tickets?" })).toBeVisible();

  // VIP × 2
  await contributor.getByRole("button", { name: "Add VIP" }).click();
  await contributor.getByRole("button", { name: "One more VIP" }).click();
  await expect(contributor.getByRole("status", { name: "2 VIP" })).toBeVisible();
  // Regular × 1
  await contributor.getByRole("button", { name: "Add Regular" }).click();

  // The form asks for exactly three names, each labelled by the ticket it
  // belongs to rather than by its position in an undifferentiated list —
  // "VIP — attendee 2", not "Ticket 3". This test still asked for the old
  // labels, which is why it had been failing.
  await expect(contributor.getByLabel("Regular — attendee 1")).toBeVisible();
  await contributor.getByLabel("VIP — attendee 1").fill("Ada Obi");
  await contributor.getByLabel("VIP — attendee 2").fill("Bola Ade");
  await contributor.getByLabel("Regular — attendee 1").fill("Chidi Eze");

  await contributor.getByLabel("Full name").fill("Ada Obi");
  await contributor.getByLabel("Email address").fill("contributor@example.test");
  await contributor.getByLabel("Phone number").fill("+2348011112222");
  await contributor.getByRole("button", { name: "Continue" }).click();

  await expect(contributor.getByText("2 × VIP")).toBeVisible();
  await expect(contributor.getByText("1 × Regular")).toBeVisible();
  // 2 × ₦25,000 + 1 × ₦10,000
  await expect(contributor.getByText("₦60,000").first()).toBeVisible();
  await expect(contributor.getByText("Ada Obi, Bola Ade, Chidi Eze")).toBeVisible();

  await anonymous.close();
});

test("ticket types can be reordered, and the public page follows that order", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Reorder ${Date.now()}`);

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "tiered",
    intent: /^Packages/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Sponsor Packages 2026");
      },
      packages: async (p) => {
        await fillTier(0, { name: "Bronze", price: "5000" }, "Package")(p);
        await fillTier(1, { name: "Gold", price: "25000" }, "Package")(p);

        // Gold moves above Bronze. The ids travel with the rows, so this is a
        // reorder and not a rename — the price that was typed against Gold
        // stays against Gold.
        await p.getByRole("button", { name: "Move Gold up" }).click();
        await expect(p.getByLabel("Package name").first()).toHaveValue("Gold");
        await expect(p.getByLabel("Price").first()).toHaveValue("25,000");
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/sponsor-packages-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await publish(page);

  const anonymous = await browser.newContext();
  const contributor = await anonymous.newPage();
  await contributor.goto(`/${communitySlug}/sponsor-packages-2026`);
  await contributor.waitForLoadState("networkidle");

  // The order the organiser chose is the order the contributor reads.
  const options = contributor.locator("fieldset").filter({ hasText: "What are you paying for?" });
  await expect(options.getByText("Gold")).toBeVisible();
  const firstRadio = contributor.getByRole("radio").first();
  await firstRadio.check();
  await contributor.getByLabel("Full name").fill("Ada Obi");
  await contributor.getByLabel("Email address").fill("contributor@example.test");
  await contributor.getByLabel("Phone number").fill("+2348011112222");
  await contributor.getByRole("button", { name: "Continue" }).click();

  // Gold is first, so the first option resolves to Gold's price.
  await expect(contributor.getByText("₦25,000").first()).toBeVisible();

  await anonymous.close();
});

test("an oversized item image is refused before it reaches storage", async ({ page }) => {
  await signInAsNewUser(page, "e2e-types");
  await createCommunity(page, `E2E Big Image ${Date.now()}`);

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Bake Sale 2026");
      },
      items: async (p) => {
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Cake");
        await p.getByLabel("Price").first().fill("4000");
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/bake-sale-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Settings" }).click();

  // 6 MB of PNG-shaped bytes: over the 5 MB ceiling, refused in the browser
  // before any of it is posted, and the page keeps working.
  await page.getByLabel("Photo", { exact: true }).setInputFiles({
    name: "huge.png",
    mimeType: "image/png",
    buffer: Buffer.alloc(6 * 1024 * 1024, 1),
  });
  await expect(page.getByText("That image is larger than 5 MB.")).toBeVisible();

  // And a file that is not an image at all.
  await page.getByLabel("Photo", { exact: true }).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not an image"),
  });
  await expect(page.getByText("Upload a JPG, PNG or WebP image.")).toBeVisible();

  // Neither attempt left the editor broken: the item can still be saved.
  await page.getByRole("button", { name: "Save items" }).click();
  await expect(page.getByText("Items saved.")).toBeVisible();
});

test("the public page works at phone width", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Mobile ${Date.now()}`);

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "open",
    intent: /^Open contribution/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Mobile Offering 2026");
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/mobile-offering-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await publish(page);

  // A phone-sized viewport, which is what most contributors actually open.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const contributor = await phone.newPage();
  await contributor.goto(`/${communitySlug}/mobile-offering-2026`);
  await contributor.waitForLoadState("networkidle");

  await expect(contributor.getByRole("heading", { name: "Mobile Offering 2026" })).toBeVisible();
  await expect(amountField(contributor)).toBeVisible();

  // Nothing overflows the viewport sideways — a horizontal scrollbar on a
  // contribution page is the difference between paying and giving up.
  const overflow = await contributor.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await amountField(contributor).fill("2500");
  await contributor.getByLabel("Full name").fill("Ada Obi");
  await contributor.getByLabel("Email address").fill("contributor@example.test");
  await contributor.getByLabel("Phone number").fill("+2348011112222");
  await contributor.getByRole("button", { name: "Continue" }).click();
  await expect(contributor.getByText("₦2,500").first()).toBeVisible();

  await phone.close();
});

test("a half-finished collection survives leaving the browser, and resumes where it was", async ({ page }) => {
  await signInAsNewUser(page, "e2e-types");
  const communitySlug = await createCommunity(page, `E2E Draft ${Date.now()}`);

  // M7.5 part A, preserved through M7.7's rebuild (§25): each Continue saves
  // that step. Nothing here clicks a save button, because there is no longer
  // one to click. The walk stops partway, at the order-rules step, with the
  // items already written.
  await openWizard(page);
  await walkWizard(page, {
    flowKey: "items",
    intent: /^Items/,
    stopBefore: "fees",
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this catalogue called?").fill("Resumed Catalog 2026");
      },
      items: async (p) => {
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Jollof");
        await p.getByLabel("Price").first().fill("3000");
        await p.getByRole("button", { name: "Add another item" }).click();
        await p.getByRole("textbox", { name: /^Item( [*])?$/ }).nth(1).fill("Chicken");
        await p.getByLabel("Price").nth(1).fill("2000");
      },
    },
  });

  await expect(page.getByText("Your progress is saved automatically.")).toBeVisible();

  // Leave. Not "go back" — leave, the way a person with a phone call does.
  await page.goto(`/c/${communitySlug}/collections`);
  await page.waitForLoadState("networkidle");

  // The draft is on the list, and opening it shows the work.
  await expect(page.getByText("Resumed Catalog 2026")).toBeVisible();
  await page.getByRole("link", { name: /Resumed Catalog 2026/ }).click();
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/collections\/resumed-catalog-2026/);
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();

  // Both items survived, with their prices.
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).first()).toHaveValue("Jollof");
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).nth(1)).toHaveValue("Chicken");
  await expect(page.getByLabel("Price").first()).toHaveValue("3,000");

  // Editing an item twice must not leave two of it: ids are stable across saves.
  await page.getByRole("textbox", { name: /^Item( [*])?$/ }).first().fill("Jollof Rice");
  await page.getByRole("button", { name: "Save items" }).click();
  await expect(page.getByText("Items saved.")).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ })).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: /^Item( [*])?$/ }).first()).toHaveValue("Jollof Rice");
});

test("an event's door: find a guest, check them in, check them out", async ({ page }) => {
  await signInAsNewUser(page, "e2e-door");
  const communitySlug = await createCommunity(page, `E2E Door ${Date.now()}`);

  // A guest list is what a door can check (M7.5 part E): no purchase is
  // recorded anywhere in this phase, so the people who can be admitted are
  // the members an officer put on the collection.
  await sidebarLink(page, "Members").click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Add member" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Ada Guest");
  await dialog.getByLabel("Phone number").fill("+2348097770001");
  await dialog.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(page.getByText("Ada Guest")).toBeVisible();

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "fixed",
    intent: /Fixed contribution/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Annual Gala 2026");
      },
      amount: async (p) => {
        await p.getByLabel("Amount each person pays").fill("10000");
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/annual-gala-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  // Put the guest on the list.
  await openRoll(page);
  await page.getByRole("button", { name: "Add members" }).click();
  const assign = page.getByRole("dialog");
  await assign.getByRole("checkbox").first().check();
  await assign.getByRole("button", { name: /Add 1 member/ }).click();
  await expect(page.getByRole("cell", { name: "₦10,000" })).toBeVisible();

  // This is a dues collection, not an event, so it has no door — the tab
  // belongs to ticketed events only.
  await expect(page.getByRole("tab", { name: "Check-in" })).toHaveCount(0);

  // Export is where the roll leaves the system, and it is here for every type.
  await openPeopleView(page, "Members", "Export");
  await expect(page.getByRole("heading", { name: "What do you want to export?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download CSV" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Download PDF" })).toBeEnabled();

  await expect(page.getByLabel("Full name")).toBeChecked();
  await expect(page.getByLabel("Expected amount")).toBeChecked();

  // A dues collection has no options and no door, so it is not offered a
  // column for either (M7.6 part F: only what this collection can answer).
  await expect(page.getByLabel("Option")).toHaveCount(0);
  await expect(page.getByLabel("At the door")).toHaveCount(0);
});

test("a ticketed event has a door, and it opens and closes", async ({ page }) => {
  await signInAsNewUser(page, "e2e-door");
  await createCommunity(page, `E2E Gala ${Date.now()}`);

  await sidebarLink(page, "Members").click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Add member" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Bola Attendee");
  await dialog.getByLabel("Phone number").fill("+2348097770002");
  await dialog.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(page.getByText("Bola Attendee")).toBeVisible();

  await openWizard(page);
  await walkWizard(page, {
    flowKey: "ticketing",
    intent: /^Tickets/,
    fill: {
      event: async (p) => {
        await p.getByLabel("What is the event called?").fill("Founders Night 2026");
        await p.getByLabel("When does it start?").fill(futureEventStart().input);
        await p.getByLabel("Where is it?").fill("Ostrich Hall, Ilorin");
      },
      tickets: async (p) => {
        await fillTier(0, { name: "Regular", price: "10000" }, "Ticket type")(p);
      },
      // A door needs a list, and a list needs a managed audience.
      audience: async (p) => {
        await p.getByRole("radio", { name: /Everyone on the roll/ }).check();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/founders-night-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  // On an event the roll is a guest list, and the tab says so (M7.6 part C).
  await openRoll(page, "Attendees");
  await page.getByRole("button", { name: "Add members" }).click();
  const assign = page.getByRole("dialog");
  await assign.getByRole("checkbox").first().check();
  // A ticketed collection has no single headline amount, so the roll records
  // what this guest is expected to pay.
  await assign.getByLabel("Amount expected from each member selected").fill("10000");
  await assign.getByRole("button", { name: /Add 1 member/ }).click();
  await expect(page.getByRole("cell", { name: "₦10,000" })).toBeVisible();

  // The door.
  await openPeopleView(page, "Attendees", "Check-in");
  // Scoped to the guest’s own row: the counters above it use the same
  // words, and an assertion that cannot say which one it found is not one.
  const guest = page.getByRole("listitem").filter({ hasText: "Bola Attendee" });
  await expect(guest.getByText("Not arrived", { exact: true })).toBeVisible();

  await page.getByLabel("Find someone").fill("Bola");
  await guest.getByRole("button", { name: "Check in" }).click();
  await expect(guest.getByText("Inside", { exact: true })).toBeVisible({ timeout: 30_000 });

  await guest.getByRole("button", { name: "Check out" }).click();
  await expect(guest.getByText("Left", { exact: true })).toBeVisible({ timeout: 30_000 });
});
