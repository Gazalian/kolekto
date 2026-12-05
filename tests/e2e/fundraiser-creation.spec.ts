import { deflateSync } from "node:zlib";
import { expect, test, type Page, type Request } from "@playwright/test";
import postgres from "postgres";
import { signInAsNewUser } from "./helpers/auth.ts";
import { openWizard } from "./helpers/wizard.ts";

/**
 * Creating a fundraiser, end to end (session 87).
 *
 * Covers the four things that broke organisers in the field:
 *
 *   · photos over 1 MB failed with "Body exceeded 1 MB limit", because the
 *     bytes travelled through a Server Action. They now go straight to a
 *     one-time signed storage URL; the action only ever sees a URL.
 *   · a refresh mid-wizard lost the draft, and a lapsed session answered a
 *     save with an HTML login page ("An unexpected response was received").
 *   · the donor always bears a fundraiser's fees — the organiser is not asked.
 *   · a fundraiser asks no extra questions and issues no references.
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

// ── A real, decodable PNG of any size, built here (no binary fixture) ───────

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An RGB PNG stored without compression, so its size is roughly width × height × 3. */
function png(width: number, height: number, seed: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(2, 9); // truecolour
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    for (let x = 0; x < width * 3; x++) raw[row + 1 + x] = (x * 7 + y * 13 + seed) & 0xff;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const LARGE_PNG = png(720, 720, 1); // ≈ 1.5 MB — over the old 1 MB Server Action limit
const SMALL_PNG = png(40, 40, 2);

const galleryInput = (page: Page) => page.locator('input[type="file"][aria-label="Campaign images"]');

async function storedFundraiser(communitySlug: string, collectionSlug: string) {
  const sql = postgres(
    process.env.SUPABASE_DB_URL ?? process.env.DATABASE_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    { max: 1, onnotice: () => {} },
  );
  try {
    const [row] = await sql<
      { fee_mode: string; codes_enabled: boolean; status: string; images: number; fields: number }[]
    >`
      select c.fee_mode::text as fee_mode, c.codes_enabled, c.status::text as status,
             (select count(*)::int from public.collection_images i where i.collection_id = c.id) as images,
             (select count(*)::int from public.collection_fields f where f.collection_id = c.id) as fields
      from public.collections c join public.communities m on m.id = c.community_id
      where m.slug = ${communitySlug} and c.slug = ${collectionSlug}`;
    return row ?? null;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test("a fundraiser takes photos over 1 MB straight to storage, survives a refresh, and asks nothing about fees, questions or references", async ({
  page,
}) => {
  await signInAsNewUser(page, "e2e-fr-create");
  const communitySlug = await createCommunity(page, `E2E Fundraiser Create ${Date.now()}`);

  // Every Server Action body and every direct storage upload, as sent.
  const actionBodies: number[] = [];
  const storagePuts: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"]) {
      actionBodies.push(request.postDataBuffer()?.length ?? 0);
    }
    if (request.method() === "PUT" && request.url().includes("/storage/v1/object/upload/sign/collection-covers/")) {
      storagePuts.push(request);
    }
  });

  await openWizard(page);
  await page.getByRole("button", { name: /^Fundraising/ }).click();
  await expect(page.getByRole("heading", { name: "Tell your story", exact: true })).toBeVisible();

  await page.getByLabel("What are you raising money for?").fill("Clinic Generator Fund");
  await page.getByLabel("What are you raising money for?").blur();

  // The draft exists now, and the address says which one: a refresh resumes it.
  await expect(page).toHaveURL(/\/collections\/new\?draft=clinic-generator-fund$/, { timeout: 45_000 });

  // ── An unsupported file is refused in words, and nothing is uploaded ─────
  await galleryInput(page).setInputFiles({ name: "notes.gif", mimeType: "image/gif", buffer: Buffer.from("GIF89a") });
  await expect(page.getByText("notes.gif: use a JPG, PNG or WebP image.")).toBeVisible();
  expect(storagePuts).toHaveLength(0);

  // ── Two photos at once, one of them ≈ 1.5 MB ─────────────────────────────
  await galleryInput(page).setInputFiles([
    { name: "generator.png", mimeType: "image/png", buffer: LARGE_PNG },
    { name: "clinic.png", mimeType: "image/png", buffer: SMALL_PNG },
  ]);
  await expect(page.getByRole("img", { name: "Cover image" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("img", { name: "Image 2" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Uploaded — not saved yet")).toHaveCount(0);

  // The bytes went to storage, never through a Server Action.
  expect(storagePuts).toHaveLength(2);
  for (const put of storagePuts) expect((await put.response())?.status()).toBe(200);
  expect(LARGE_PNG.length).toBeGreaterThan(1024 * 1024);
  expect(Math.max(0, ...actionBodies)).toBeLessThan(64 * 1024);

  // ── Remove one, refresh, and the draft comes back as it was left ─────────
  await page.getByRole("button", { name: "Remove image 2" }).click();
  await expect(page.getByRole("img", { name: "Image 2" })).toHaveCount(0);
  await expect(page.getByText("Saving…")).toHaveCount(0);

  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\?draft=clinic-generator-fund$/);
  await expect(page.getByLabel("What are you raising money for?")).toHaveValue("Clinic Generator Fund");
  await expect(page.getByRole("img", { name: "Cover image" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Image 2" })).toHaveCount(0);

  // ── Goal: the fee policy is stated, not asked ────────────────────────────
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByLabel("Fundraising goal")).toBeVisible({ timeout: 45_000 });
  await page.getByLabel("Fundraising goal").fill("750000");
  await expect(page.getByText("Payment fees", { exact: true })).toBeVisible();
  await expect(page.getByText(/plus applicable fees, so you receive the full amount they gave/)).toBeVisible();
  await expect(page.getByRole("group", { name: "Who should cover payment fees?" })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "You absorb fees" })).toHaveCount(0);

  // ── The remaining steps: no questions, no references ─────────────────────
  for (let step = 0; step < 4; step++) {
    if (await page.getByRole("button", { name: "Open this draft" }).isVisible()) break;
    await expect(page.getByText(/Extra questions|Contributor references/)).toHaveCount(0);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.waitForLoadState("networkidle");
  }
  await expect(page.getByRole("button", { name: "Open this draft" })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("Added to what the donor gives — you receive the full amount")).toBeVisible();
  await expect(page.getByText("References", { exact: true })).toHaveCount(0);

  // ── What the database holds is what the screen said ──────────────────────
  const draft = await storedFundraiser(communitySlug, "clinic-generator-fund");
  expect(draft).not.toBeNull();
  expect(draft!.fee_mode).toBe("contributor_pays");
  expect(draft!.codes_enabled).toBe(false);
  expect(draft!.fields).toBe(0);
  expect(draft!.images).toBe(1);

  // ── Reopen from the collections list: same draft, same photo ─────────────
  // Direct navigation to the resume route lands in the wizard — not on the
  // community page, not on sign-in.
  await page.goto(`/c/${communitySlug}/collections/clinic-generator-fund/continue`);
  await page.waitForLoadState("networkidle");
  await expect(page).toHaveURL(/\/collections\/clinic-generator-fund\/continue$/);
  await expect(page.getByRole("button", { name: "Open this draft" }).or(page.getByRole("button", { name: "Continue", exact: true })).first()).toBeVisible({ timeout: 45_000 });

  // ── Publish, and the donor still pays the fees ───────────────────────────
  await page.goto(`/c/${communitySlug}/collections/clinic-generator-fund`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Open", { exact: true })).toBeVisible({ timeout: 45_000 });

  const published = await storedFundraiser(communitySlug, "clinic-generator-fund");
  expect(published!.status).not.toBe("draft");
  expect(published!.fee_mode).toBe("contributor_pays");
});

test("a lapsed session is reported as one, and nothing claims the work was kept when it was not", async ({ page, context }) => {
  await signInAsNewUser(page, "e2e-fr-session");
  const communitySlug = await createCommunity(page, `E2E Fundraiser Session ${Date.now()}`);

  await openWizard(page);
  await page.getByRole("button", { name: /^Fundraising/ }).click();
  await page.getByLabel("What are you raising money for?").fill("Borehole Appeal");
  await page.getByLabel("What are you raising money for?").blur();
  await expect(page).toHaveURL(/\?draft=borehole-appeal$/, { timeout: 45_000 });

  // The session ends while the page is open (signed out in another tab,
  // cookies cleared, refresh token revoked — all look the same from here).
  await context.clearCookies();
  await page.getByRole("button", { name: "Continue", exact: true }).click();

  await expect(page.getByText("Your session has ended. Sign in again to continue.").first()).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText(/unexpected response/i)).toHaveCount(0);
  await expect(page.getByText(/nothing you typed is lost/i)).toHaveCount(0);
  const signIn = page.getByRole("link", { name: "Sign in again in a new tab" });
  await expect(signIn).toBeVisible();
  await expect(signIn).toHaveAttribute("href", /\/login\?next=/);
  // The organiser is still on the page with what they typed.
  await expect(page.getByLabel("What are you raising money for?")).toHaveValue("Borehole Appeal");

  // A plain page load, by contrast, goes to sign-in and remembers where it was going.
  await page.goto(`/c/${communitySlug}/collections/new?draft=borehole-appeal`);
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(decodeURIComponent(new URL(page.url()).searchParams.get("next") ?? "")).toBe(
    `/c/${communitySlug}/collections/new?draft=borehole-appeal`,
  );
});
