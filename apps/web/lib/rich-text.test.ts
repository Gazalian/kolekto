import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichText, richTextSummary, richTextToPlain, safeHref } from "./rich-text.tsx";

const html = (source: string) => renderToStaticMarkup(createElement(RichText, { source }));

describe("RichText — what the editor writes", () => {
  it("renders bold, italic and strikethrough", () => {
    const out = html("**bold** *italic* ~~gone~~");
    expect(out).toContain("<strong>bold</strong>");
    expect(out).toContain("<em>italic</em>");
    expect(out).toContain("<s>gone</s>");
  });

  it("renders bullet and numbered lists", () => {
    const out = html("- one\n- two\n\n1. first\n2. second");
    expect(out).toMatch(/<ul><li>one<\/li><li>two<\/li><\/ul>/);
    expect(out).toMatch(/<ol><li>first<\/li><li>second<\/li><\/ol>/);
  });

  it("renders headings one level below the page title", () => {
    expect(html("## Where the money goes")).toContain("<h3>Where the money goes</h3>");
    expect(html("### Details")).toContain("<h4>Details</h4>");
  });

  it("renders links, and recognises a pasted address on its own", () => {
    expect(html("[our site](https://example.org)")).toMatch(/<a href="https:\/\/example.org\/"[^>]*>our site<\/a>/);
    expect(html("See https://example.org/plan today")).toMatch(/<a href="https:\/\/example.org\/plan"/);
    expect(html("[mail us](mailto:hi@example.org)")).toContain('href="mailto:hi@example.org"');
  });

  it("opens outside links in a new tab without handing over the page", () => {
    expect(html("[x](https://example.org)")).toContain('rel="noopener noreferrer nofollow ugc"');
  });
});

describe("RichText — descriptions saved before the editor existed", () => {
  it("keeps plain text and its line breaks", () => {
    const out = html("Annual dues for 2026.\nPay before March.\n\nThank you!");
    expect(out).toContain("Annual dues for 2026.<br/>Pay before March.");
    expect(out).toContain("<p>Thank you!</p>");
  });

  it("does not turn snake_case or emails into italics", () => {
    const out = html("Write to john_doe_x@example.org about file_name_here");
    expect(out).not.toContain("<em>");
  });

  it("does not turn arithmetic into italics", () => {
    expect(html("2 * 3 * 4 = 24")).not.toContain("<em>");
  });
});

describe("RichText — unsafe input", () => {
  it("never renders raw HTML: a script is shown as text", () => {
    const out = html('Hello <script>alert("x")</script>');
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("does not render an event-handler attribute", () => {
    const out = html('<img src=x onerror="alert(1)">');
    expect(out).not.toMatch(/<img/);
    expect(out).toContain("&lt;img");
  });

  it("refuses javascript: and data: links, keeping the words", () => {
    const js = html("[click](javascript:alert(1))");
    expect(js).not.toContain("href");
    expect(js).toContain("click");
    expect(html("[x](data:text/html;base64,PHNjcmlwdD4=)")).not.toContain("href");
  });

  it("does not render images", () => {
    const out = html("![a cat](https://example.org/cat.png)");
    expect(out).not.toContain("<img");
    expect(out).toContain("a cat");
  });

  it("renders nothing for empty text", () => {
    expect(html("")).toBe("");
    expect(html("   ")).toBe("");
  });
});

describe("plain text", () => {
  it("strips the formatting and keeps the words", () => {
    expect(richTextToPlain("## Goal\n\n**Raise** *funds* for [the roof](https://example.org)\n\n- tiles\n- labour")).toBe(
      "Goal\nRaise funds for the roof\ntiles\nlabour",
    );
  });

  it("flattens and clamps a summary", () => {
    expect(richTextSummary("**a**\n\nb", 300)).toBe("a b");
    expect(richTextSummary("x".repeat(20), 10)).toBe(`${"x".repeat(9)}…`);
    expect(richTextSummary(null)).toBe("");
  });
});

describe("safeHref", () => {
  it("allows only http, https and mailto", () => {
    expect(safeHref("https://example.org")).toBe("https://example.org/");
    expect(safeHref("mailto:a@b.co")).toBe("mailto:a@b.co");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("JAVASCRIPT:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,hi")).toBeNull();
    expect(safeHref("/relative")).toBeNull();
    expect(safeHref("")).toBeNull();
  });
});
