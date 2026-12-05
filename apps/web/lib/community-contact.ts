/**
 * Links for a community's public contact details (20261207100000). The
 * numbers are stored E.164 by app.update_community_profile, so these only
 * shape them; anything malformed yields no link rather than a wrong one.
 */

const E164 = /^\+[1-9][0-9]{6,14}$/;

/** `tel:` link for a stored E.164 number; null when it is not one. */
export function telHref(e164: string | null | undefined): string | null {
  return typeof e164 === "string" && E164.test(e164) ? `tel:${e164}` : null;
}

/** WhatsApp click-to-chat link (digits only, no "+"); null when the number is not E.164. */
export function whatsappHref(e164: string | null | undefined): string | null {
  return typeof e164 === "string" && E164.test(e164) ? `https://wa.me/${e164.slice(1)}` : null;
}

/** `mailto:` link; null for anything that is not a plain single address. */
export function mailtoHref(email: string | null | undefined): string | null {
  if (typeof email !== "string") return null;
  const trimmed = email.trim();
  return /^[^\s@?&#]+@[^\s@?&#]+\.[^\s@?&#]+$/.test(trimmed) ? `mailto:${trimmed}` : null;
}

/** "+234 803 123 4567" for Nigerian numbers, the stored form otherwise. */
export function formatPhone(e164: string): string {
  const ng = /^\+234([0-9]{3})([0-9]{3})([0-9]{4})$/.exec(e164);
  return ng ? `+234 ${ng[1]} ${ng[2]} ${ng[3]}` : e164;
}
