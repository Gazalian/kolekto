import type { Page } from "@playwright/test";

/**
 * Rewrites one string field of a contributor's Server Action request on the
 * wire, after it leaves the page.
 *
 * Since session 76 the public form stops a contributor before the server does:
 * the basket's steppers stop at the per-order limit and the remaining stock,
 * and an open amount below the minimum is refused in the browser. That is
 * convenience; the guarantee under test is that the SERVER refuses such an
 * order whatever the browser sends. Forging the request keeps those
 * assertions as strong as they were when the fields were free text.
 *
 * Only the first `"<field>":"<from>"` in a Server Action POST body changes.
 * Returns a check that the forgery actually happened, so a test cannot pass by
 * never sending the forged request.
 */
export async function forgeFieldOnTheWire(page: Page, field: string, from: string, to: string): Promise<() => boolean> {
  let forged = false;
  const needle = `"${field}":"${from}"`;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const body = request.method() === "POST" && request.headers()["next-action"] ? (request.postData() ?? "") : "";
    if (!forged && body.includes(needle)) {
      forged = true;
      await route.continue({ postData: body.replace(needle, `"${field}":"${to}"`) });
      return;
    }
    await route.continue();
  });
  return () => forged;
}

/** A basket line's quantity, rewritten on the wire (see forgeFieldOnTheWire). */
export const forgeQuantityOnTheWire = (page: Page, from: number, to: number): Promise<() => boolean> =>
  forgeFieldOnTheWire(page, "quantity", String(from), String(to));
