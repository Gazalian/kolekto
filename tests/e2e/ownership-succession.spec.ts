import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { signInAsNewUser } from "./helpers/auth.ts";

/**
 * Ownership succession and second-approver eligibility (20261212100000),
 * through the real browser, the real server actions and the real database
 * functions. Fixtures that have no UI of their own yet in this flow (making
 * the second account an official, naming the notification contact) are
 * written over the same direct connection the other specs' helpers use.
 */

const DB_URL = process.env.DATABASE_URL ?? process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

async function withSql<T>(fn: (sql: postgres.Sql<Record<string, never>>) => Promise<T>): Promise<T> {
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test("the last owner chooses a successor, the successor accepts, and ownership moves", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  const ownerEmail = await signInAsNewUser(page, "e2e-succ-owner");

  await page.getByRole("link", { name: /^(\+ )?New community$/ }).click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Community name").fill(`E2E Hand-over ${stamp}`);
  await page.getByLabel("Type").selectOption("university_association");
  await page.getByRole("button", { name: "Create community" }).click();
  await expect(page).toHaveURL(/\/c\//);
  const slug = new URL(page.url()).pathname.split("/")[2]!;

  const heirContext = await browser.newContext();
  const heir = await heirContext.newPage();
  const heirEmail = await signInAsNewUser(heir, "e2e-succ-heir");

  // Distinct names, and the second account becomes an official of the community.
  const ids = await withSql(async (sql) => {
    const [o] = await sql<{ id: string }[]>`update public.users set full_name = ${`Owner ${stamp}`} where email = ${ownerEmail} returning id`;
    const [h] = await sql<{ id: string }[]>`update public.users set full_name = ${`Heir ${stamp}`} where email = ${heirEmail} returning id`;
    const [c] = await sql<{ id: string }[]>`select id from public.communities where slug = ${slug}`;
    await sql`insert into public.officer_terms (community_id, user_id, role, title, actor_name_snapshot, start_reason, created_by)
              values (${c!.id}, ${h!.id}, 'official', 'Treasurer', ${`Heir ${stamp}`}, 'invited', ${o!.id})`;
    return { owner: o!.id, heir: h!.id, community: c!.id };
  });

  // ── The owner: Resign opens the successor choice, never listing themself ──
  await page.goto(`/c/${slug}/settings`);
  await page.getByRole("button", { name: "team" }).click();
  await page.getByRole("button", { name: "Resign" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose your successor" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Before leaving this community, you must appoint another verified member")).toBeVisible();
  await expect(dialog.getByRole("radio")).toHaveCount(1);
  await expect(dialog.getByText(`Heir ${stamp}`)).toBeVisible();
  await expect(dialog.getByText(`Owner ${stamp}`)).toHaveCount(0);

  await dialog.getByRole("radio").check();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("becomes the community’s owner, with every owner responsibility and permission")).toBeVisible();
  const send = dialog.getByRole("button", { name: "Send hand-over request" });
  await expect(send).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await send.click();
  await expect(page.getByText(/waiting for them to accept/)).toBeVisible();
  // 20261212100100: the offer lapses after 14 days, and says when.
  await expect(page.getByText(/The request expires on \d{1,2} \w{3} \d{4}/)).toBeVisible();

  // Nothing has changed yet.
  const before = await withSql((sql) => sql<{ role: string }[]>`
    select role::text as role from public.officer_terms where community_id = ${ids.community} and user_id = ${ids.owner} and ended_at is null`);
  expect(before.map((r) => r.role)).toEqual(["owner"]);

  // ── The successor accepts ─────────────────────────────────────────────────
  await heir.goto(`/c/${slug}/settings`);
  await heir.getByRole("button", { name: "team" }).click();
  await expect(heir.getByText(`Owner ${stamp}`).first()).toBeVisible();
  await expect(heir.getByText(/has asked you to take over as owner/)).toBeVisible();
  await expect(heir.getByText(/Answer by \d{1,2} \w{3} \d{4}/)).toBeVisible();
  await heir.getByRole("button", { name: "Review and accept" }).click();
  const accept = heir.getByRole("button", { name: "Accept ownership" });
  await expect(accept).toBeDisabled();
  await heir.getByRole("checkbox", { name: /I accept ownership/ }).check();
  await accept.click();
  await expect(heir.getByText(/has asked you to take over as owner/)).toHaveCount(0);

  const after = await withSql((sql) => sql<{ user_id: string; role: string; start_reason: string }[]>`
    select user_id, role::text as role, start_reason::text as start_reason from public.officer_terms
    where community_id = ${ids.community} and ended_at is null`);
  expect(after).toEqual([{ user_id: ids.heir, role: "owner", start_reason: "handover" }]);

  // ── The new (main) owner: the approver list never offers the main owner ───
  await withSql(async (sql) => {
    await sql`insert into public.community_governance_contacts (community_id, user_id, designated_by)
              values (${ids.community}, ${ids.heir}, ${ids.heir})`;
  });
  await heir.reload();
  await heir.getByRole("button", { name: "team" }).click();
  await expect(heir.getByText(/Owner — full control/)).toBeVisible();
  await expect(heir.getByRole("button", { name: "Designate second approver" })).toHaveCount(0);

  // ── 20261212100200: no owner at all is offered — an invited co-owner joins
  // beside an admin; only the admin can be chosen ─────────────────────────────
  await withSql(async (sql) => {
    for (const [role, name] of [["owner", `CoOwner ${stamp}`], ["admin", `Admin ${stamp}`]] as const) {
      const id = crypto.randomUUID();
      const email = `e2e-succ-${role}-${stamp}@example.test`;
      await sql`insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at)
                values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email}, now())`;
      await sql`insert into public.users (id, full_name, email) values (${id}, ${name}, ${email})
                on conflict (id) do update set full_name = excluded.full_name`;
      await sql`insert into public.officer_terms (community_id, user_id, role, actor_name_snapshot, start_reason, created_by)
                values (${ids.community}, ${id}, ${role}, ${name}, 'invited', ${ids.heir})`;
    }
  });
  await heir.reload();
  await heir.getByRole("button", { name: "team" }).click();
  await heir.getByRole("button", { name: "Designate second approver" }).click();
  const approverSelect = heir.getByRole("combobox", { name: "Second approver" });
  await expect(approverSelect).toBeVisible();
  const offered = await approverSelect.locator("option:not([disabled])").allTextContents();
  expect(offered.some((o) => o.includes(`Admin ${stamp}`))).toBe(true);
  expect(offered.some((o) => o.includes(`CoOwner ${stamp}`) || o.includes(`Heir ${stamp}`))).toBe(false);

  await heirContext.close();
});
