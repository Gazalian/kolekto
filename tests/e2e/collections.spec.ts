import { expect, test, type Page } from "@playwright/test";
import { signInAsNewUser } from "./helpers/auth.ts";
import { openRoll } from "./helpers/collection-detail.ts";
import { enableMembershipIds, identifyWithMembershipId, issueMembershipId } from "./helpers/membership-id.ts";
import { sidebarLink } from "./helpers/nav.ts";
import { expectPaymentReview } from "./helpers/payments.ts";
import { fillTier, openWizard, walkWizard } from "./helpers/wizard.ts";

/**
 * The Phase 3 golden path, in a real browser against the real local stack:
 *
 *   sign in → create a community → create a collection → assign a member
 *   → publish → open the public link with no session → contribute
 *
 * Phase 2's lesson, written into its own spec, was that a green typecheck and a
 * green build say nothing about whether the application runs. These tests exist
 * for the same reason and are the only evidence that this phase works.
 */

// These journeys are longer than Phase 2's (sign in, create a community, add a
// member, six creation steps, assign, publish, then a second browser context
// for the public page). The 60s default in playwright.config.ts was sized for
// the 8-step Phase 2 path; each server action here is a round trip through the
// direct Postgres connection plus a full RSC re-render, and the sum comfortably
// exceeds it on a machine also running the Supabase stack.
test.describe.configure({ timeout: 180_000 });

/** Returns the community's slug, which is also the first segment of every collection's public address. */
async function createCommunity(page: Page, name: string): Promise<string> {
  // "+ New community" before the communities-page redesign, "New community" after it.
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

test("create a fixed collection, assign a member, publish it, and contribute from the public page", async ({
  page,
  browser,
}) => {
  await signInAsNewUser(page, "e2e-collections");
  const communitySlug = await createCommunity(page, `E2E Collections ${Date.now()}`);

  // A member to be expected to pay. Managed collections are the half of the
  // product that answers "who has not paid", so the member comes first.
  await sidebarLink(page, "Members").click();
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Add member" }).click();
  const memberDialog = page.getByRole("dialog");
  await memberDialog.getByLabel("Full name").fill("Chidi Eze");
  await memberDialog.getByLabel("Phone number").fill("+2348011112222");
  await memberDialog.getByRole("button", { name: "Add member", exact: true }).click();
  await expect(page.getByText("Chidi Eze")).toBeVisible();

  // Members of a managed collection identify with the ID an officer issues them.
  await enableMembershipIds(page, communitySlug, "FELLOW");
  const chidiId = await issueMembershipId(page, communitySlug, "Chidi Eze");

  // ── Create ────────────────────────────────────────────────────────────────
  await sidebarLink(page, "Collections").click();
  await expect(page).toHaveURL(/\/c\/[^/]+\/collections$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("No collections yet")).toBeVisible();

  await page.getByRole("main").getByRole("link", { name: "New collection", exact: true }).click();
  await page.waitForLoadState("networkidle");

  // The fixed flow, walked by the flow's own definition. `walkWizard` asserts
  // each heading as it arrives, so this journey also proves the fixed flow
  // asks its nine steps in its own order (M7.7 §12).
  await walkWizard(page, {
    flowKey: "fixed",
    intent: /Fixed contribution/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Departmental Dues 2026");
        await p.getByRole("textbox", { name: "What is it for?" }).fill("Dues for the 2026 session.");
      },
      amount: async (p) => {
        await p.getByLabel("Amount each person pays").fill("5000");
      },
      fees: async (p) => {
        // Part 3: the policy is stated without asserting a figure Kolekto has
        // not committed to. The computed split lives behind the estimate.
        // Contributors pay the fees unless the organiser says otherwise.
        await expect(p.getByRole("radio", { name: "Contributor pays" })).toBeChecked();
        await expect(p.getByText("₦5,000 + applicable fees")).toBeVisible();
        await expect(p.getByText(/nothing has been charged/i)).toBeVisible();
      },
      audience: async (p) => {
        // The fixed flow is managed, so the whole roll is the default — which
        // is what makes the collection answer "who has not paid".
        await expect(p.getByRole("radio", { name: /Everyone on the roll/ })).toBeChecked();
      },
      questions: async (p) => {
        await p.getByRole("button", { name: "Add a question" }).click();
        await p.getByLabel("Question").fill("House number");
      },
    },
  });

  // Saving runs several server actions in sequence, so this one assertion gets
  // a longer budget than the default rather than the whole suite getting one.
  await expect(page).toHaveURL(/\/collections\/departmental-dues-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();

  // A draft is not public. The address exists, but nothing is served at it.
  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  const draftResponse = await anonymousPage.goto(`/${communitySlug}/departmental-dues-2026`);
  expect(draftResponse?.status()).toBe(404);

  // ── Assign ────────────────────────────────────────────────────────────────
  await openRoll(page);
  await expect(page.getByText("No members have been added to this collection yet")).toBeVisible();

  await page.getByRole("button", { name: "Add members" }).click();
  const assignDialog = page.getByRole("dialog");
  await assignDialog.getByRole("checkbox").first().check();
  await assignDialog.getByRole("button", { name: /Add 1 member/ }).click();

  await expect(page.getByRole("cell", { name: "₦5,000" })).toBeVisible();
  await expect(page.getByText("Not yet paid")).toBeVisible();

  // ── Publish ───────────────────────────────────────────────────────────────
  await page.getByRole("button", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Review and publish" }).click();
  const publishDialog = page.getByRole("dialog");
  await expect(publishDialog.getByText(`/${communitySlug}/departmental-dues-2026`)).toBeVisible();
  await publishDialog.getByRole("button", { name: "Publish", exact: true }).click();

  await expect(page.getByText("Open", { exact: true })).toBeVisible();
  // Published, so the header's Share offers the working link rather than a draft warning.
  await expect(page.getByRole("button", { name: "Share" })).toHaveAttribute("title", "Share this collection");

  // ── Contribute, with no account and no session ────────────────────────────
  await anonymousPage.goto(`/${communitySlug}/departmental-dues-2026`);
  await anonymousPage.waitForLoadState("networkidle");

  await expect(anonymousPage.getByRole("heading", { name: "Departmental Dues 2026" })).toBeVisible();
  await expect(anonymousPage.getByText("₦5,000").first()).toBeVisible();
  await expect(anonymousPage.getByText("Dues for the 2026 session.")).toBeVisible();

  // A managed collection asks a named list, so the contributor identifies
  // themselves before anything else (M7, A2.5). Until they do, the form is not shown.
  await expect(anonymousPage.getByLabel("Full name")).toBeHidden();
  await identifyWithMembershipId(anonymousPage, chidiId);

  // The collection's own question is asked, separately from contact details.
  await expect(anonymousPage.getByLabel("House number")).toBeVisible();

  await anonymousPage.getByRole("button", { name: "Continue" }).click();
  // A contributor with no way to be reached is refused before anything is
  // submitted: the browser's own `required` validation focuses the first
  // empty contact field rather than advancing to the review step. The name is
  // already filled from the identified member, so that field is the email. The
  // server-side `CONTACT_REQUIRED` message in actions.ts remains as
  // defense-in-depth for anyone bypassing the HTML form.
  await expect(anonymousPage.getByLabel("Full name")).toHaveValue("Chidi Eze");
  await expect(anonymousPage.getByLabel("Email address")).toBeFocused();

  await anonymousPage.getByLabel("Full name").fill("Ada Obi");
  await anonymousPage.getByLabel("Email address").fill("ada@example.test");
  await anonymousPage.getByLabel("Phone number").fill("+2348011119999");
  await anonymousPage.getByLabel("House number").fill("14B Sobi Close");
  await anonymousPage.getByRole("button", { name: "Continue" }).click();

  await expect(anonymousPage.getByText("₦5,000").first()).toBeVisible();
  // The honest confirmation: the frozen figures for ₦5,000, and a Pay button —
  // no receipt, no "payment successful".
  await expectPaymentReview(anonymousPage, { contributorName: "Ada Obi", contribution: "₦5,000" });

  await anonymous.close();
});

test("a tiered collection prices a contribution from the option the contributor chose", async ({ page, browser }) => {
  await signInAsNewUser(page, "e2e-collections");
  const communitySlug = await createCommunity(page, `E2E Tiers ${Date.now()}`);

  await openWizard(page);

  // The packages flow rather than the ticketed one: this test is about pricing
  // from the chosen option, and a ticketed event would also ask for a date and
  // a venue (covered in collection-types.spec.ts).
  await walkWizard(page, {
    flowKey: "tiered",
    intent: /^Packages/,
    fill: {
      basics: async (p) => {
        await p.getByLabel("What is this collection called?").fill("Alumni Dinner 2026");
      },
      // Two packages, deliberately priced far apart so the confirmation cannot
      // pass by accident: the 2026-08-06 incident charged the first option's
      // price for every selection.
      packages: async (p) => {
        await fillTier(0, { name: "Standard", price: "5000" }, "Package")(p);
        await fillTier(1, { name: "VIP", price: "20000" }, "Package")(p);
      },
      fees: async (p) => {
        // One example per package, because absorbing fees on ₦5,000 and on
        // ₦20,000 are two different decisions and one averaged line would
        // hide that.
        await expect(p.getByText("₦5,000 + applicable fees")).toBeVisible();
        await expect(p.getByText("₦20,000 + applicable fees")).toBeVisible();
        await expect(p.getByText("Standard")).toBeVisible();
        await expect(p.getByText("VIP")).toBeVisible();
      },
    },
  });

  await expect(page).toHaveURL(/\/collections\/alumni-dinner-2026/, { timeout: 45_000 });
  await page.waitForLoadState("networkidle");

  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();

  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  await anonymousPage.goto(`/${communitySlug}/alumni-dinner-2026`);
  await anonymousPage.waitForLoadState("networkidle");

  await anonymousPage.getByRole("radio").nth(1).check(); // VIP
  await anonymousPage.getByLabel("Full name").fill("Ada Obi");
  await anonymousPage.getByLabel("Email address").fill("contributor@example.test");
  await anonymousPage.getByLabel("Phone number").fill("+2348011112222");
  await anonymousPage.getByRole("button", { name: "Continue" }).click();

  await expect(anonymousPage.getByText("VIP")).toBeVisible();
  await expect(anonymousPage.getByText("₦20,000").first()).toBeVisible();

  await anonymous.close();
});
