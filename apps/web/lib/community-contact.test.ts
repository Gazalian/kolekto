import { describe, expect, it } from "vitest";
import { formatPhone, mailtoHref, telHref, whatsappHref } from "./community-contact.ts";

describe("community contact links", () => {
  it("links stored E.164 numbers to calls and WhatsApp", () => {
    expect(telHref("+2348031234567")).toBe("tel:+2348031234567");
    expect(whatsappHref("+2348031234567")).toBe("https://wa.me/2348031234567");
  });

  it("gives no link for anything that is not E.164", () => {
    expect(telHref("08031234567")).toBeNull();
    expect(whatsappHref("+234 803")).toBeNull();
    expect(whatsappHref("javascript:alert(1)")).toBeNull();
    expect(telHref(null)).toBeNull();
  });

  it("links a single plain email address only", () => {
    expect(mailtoHref("hello@community.ng")).toBe("mailto:hello@community.ng");
    expect(mailtoHref("a@b.ng?cc=x@y.ng")).toBeNull();
    expect(mailtoHref("not an email")).toBeNull();
    expect(mailtoHref(undefined)).toBeNull();
  });

  it("groups Nigerian numbers for reading", () => {
    expect(formatPhone("+2348031234567")).toBe("+234 803 123 4567");
    expect(formatPhone("+447700900123")).toBe("+447700900123");
  });
});
