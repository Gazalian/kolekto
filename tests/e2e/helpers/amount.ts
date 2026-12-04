import type { Locator, Page } from "@playwright/test";

/**
 * The typed-amount field of an open collection's public form.
 *
 * Since session 76 the question is the fieldset's legend ("How much would you
 * like to contribute?", or "Choose an amount" on a fundraiser) and the field
 * itself is "Amount", or "Or enter your own amount" beside one-tap amounts.
 * Found through the group so a test does not depend on which of those shows.
 */
export const amountField = (page: Page): Locator =>
  page
    .getByRole("group", { name: /^(How much would you like to contribute\?|Choose an amount)$/ })
    .getByRole("textbox");
