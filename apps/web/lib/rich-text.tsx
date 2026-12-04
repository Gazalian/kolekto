import { Lexer, type Token, type Tokens } from "marked";
import type { ReactNode } from "react";

/**
 * Long-form text a host writes — a collection's description, a fundraiser's
 * story, an option's or item's description — stored as a small Markdown
 * subset in the same text columns as before.
 *
 * ── WHY MARKDOWN ────────────────────────────────────────────────────────────
 *
 * Every description saved before the rich editor existed is plain text, and
 * plain text IS Markdown: it stays readable and editable with no migration
 * and no rewrite of a single row. The subset the editor writes is bold,
 * italic, strikethrough, headings, bullet and numbered lists and links.
 * Single line breaks are kept (`breaks: true`), which is how the old
 * `whitespace-pre-line` paragraphs already rendered.
 *
 * ── WHY IT IS SAFE ──────────────────────────────────────────────────────────
 *
 * Nothing here produces HTML. `marked`'s LEXER turns the text into tokens and
 * this module turns tokens into React elements, which escape every string.
 * Raw HTML in the source (`<script>`, `<img onerror>`) arrives as an `html`
 * token and is rendered as the literal text it is. A link is rendered only
 * when its address is http, https or mailto; anything else (`javascript:`,
 * `data:`) is shown as plain text. External links open in a new tab with
 * `rel="noopener noreferrer nofollow ugc"`.
 */

const LEX_OPTIONS = { gfm: true, breaks: true } as const;

/** The protocols a stored link may use. */
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** A link's address if it is safe to render as a link, otherwise null. */
export function safeHref(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    const url = new URL(trimmed);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function lex(source: string): Token[] {
  try {
    return new Lexer(LEX_OPTIONS).lex(source);
  } catch {
    // The lexer does not throw on any input it has been fed in tests; if it
    // ever did, the text is still shown — as the plain text it is.
    return [{ type: "paragraph", raw: source, text: source, tokens: [{ type: "text", raw: source, text: source }] }];
  }
}

// ── Plain text ────────────────────────────────────────────────────────────

function inlinePlain(tokens: readonly Token[] | undefined): string {
  if (!tokens) return "";
  return tokens
    .map((token) => {
      switch (token.type) {
        case "br":
          return "\n";
        case "link":
        case "strong":
        case "em":
        case "del":
          return inlinePlain((token as Tokens.Link | Tokens.Strong | Tokens.Em | Tokens.Del).tokens);
        case "text": {
          const text = token as Tokens.Text;
          return text.tokens ? inlinePlain(text.tokens) : text.text;
        }
        case "image":
          return (token as Tokens.Image).text;
        case "codespan":
          return (token as Tokens.Codespan).text;
        case "escape":
          return (token as Tokens.Escape).text;
        default:
          return "raw" in token ? String(token.raw) : "";
      }
    })
    .join("");
}

function blockPlain(tokens: readonly Token[]): string[] {
  const lines: string[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "hr":
        break;
      case "paragraph":
      case "heading":
        lines.push(inlinePlain((token as Tokens.Paragraph | Tokens.Heading).tokens));
        break;
      case "list":
        for (const item of (token as Tokens.List).items) lines.push(blockPlain(item.tokens).join(" "));
        break;
      case "blockquote":
        lines.push(...blockPlain((token as Tokens.Blockquote).tokens));
        break;
      case "text": {
        const text = token as Tokens.Text;
        lines.push(text.tokens ? inlinePlain(text.tokens) : text.text);
        break;
      }
      default:
        if ("text" in token && typeof token.text === "string") lines.push(token.text);
        else if ("raw" in token) lines.push(String(token.raw));
    }
  }
  return lines.filter((line) => line.trim() !== "");
}

/**
 * The words without the formatting, for places that show text, not a
 * document: page metadata, share text, a one-line summary in a list.
 */
export function richTextToPlain(source: string | null | undefined): string {
  if (!source) return "";
  return blockPlain(lex(source))
    .join("\n")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
}

/** The same, on one line: for a summary that is clamped or sent as a meta description. */
export function richTextSummary(source: string | null | undefined, maxLength = 300): string {
  const flat = richTextToPlain(source).replace(/\s+/g, " ").trim();
  return flat.length > maxLength ? `${flat.slice(0, maxLength - 1).trimEnd()}…` : flat;
}

// ── React ─────────────────────────────────────────────────────────────────

function renderInline(tokens: readonly Token[] | undefined, keyPrefix: string): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((token, index) => {
    const key = `${keyPrefix}.${index}`;
    switch (token.type) {
      case "strong":
        return <strong key={key}>{renderInline((token as Tokens.Strong).tokens, key)}</strong>;
      case "em":
        return <em key={key}>{renderInline((token as Tokens.Em).tokens, key)}</em>;
      case "del":
        return <s key={key}>{renderInline((token as Tokens.Del).tokens, key)}</s>;
      case "br":
        return <br key={key} />;
      case "codespan":
        return <code key={key}>{(token as Tokens.Codespan).text}</code>;
      case "link": {
        const link = token as Tokens.Link;
        const href = safeHref(link.href);
        const children = renderInline(link.tokens, key);
        if (!href) return <span key={key}>{children}</span>;
        const external = !href.startsWith("mailto:");
        return (
          <a
            key={key}
            href={href}
            className="font-medium text-[var(--color-primary)] underline underline-offset-2 hover:no-underline"
            {...(external ? { target: "_blank", rel: "noopener noreferrer nofollow ugc" } : {})}
          >
            {children}
          </a>
        );
      }
      case "text": {
        const text = token as Tokens.Text;
        return text.tokens ? <span key={key}>{renderInline(text.tokens, key)}</span> : text.text;
      }
      case "escape":
        return (token as Tokens.Escape).text;
      case "image":
        // Images are not part of the subset; the alt text stands in.
        return (token as Tokens.Image).text;
      default:
        // html and anything unknown: the literal source, escaped by React.
        return "raw" in token ? String(token.raw) : null;
    }
  });
}

function renderBlocks(tokens: readonly Token[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  tokens.forEach((token, index) => {
    const key = `${keyPrefix}.${index}`;
    switch (token.type) {
      case "space":
        break;
      case "paragraph":
        out.push(<p key={key}>{renderInline((token as Tokens.Paragraph).tokens, key)}</p>);
        break;
      case "heading": {
        const heading = token as Tokens.Heading;
        // A heading inside a description is a sub-heading of the page, whose
        // own title is the h1: one level, styled by the container.
        out.push(
          heading.depth <= 2 ? (
            <h3 key={key}>{renderInline(heading.tokens, key)}</h3>
          ) : (
            <h4 key={key}>{renderInline(heading.tokens, key)}</h4>
          ),
        );
        break;
      }
      case "list": {
        const list = token as Tokens.List;
        const items = list.items.map((item, itemIndex) => (
          <li key={`${key}.${itemIndex}`}>{renderListItem(item, `${key}.${itemIndex}`)}</li>
        ));
        out.push(
          list.ordered ? (
            <ol key={key} start={typeof list.start === "number" && list.start !== 1 ? list.start : undefined}>
              {items}
            </ol>
          ) : (
            <ul key={key}>{items}</ul>
          ),
        );
        break;
      }
      case "blockquote":
        out.push(<blockquote key={key}>{renderBlocks((token as Tokens.Blockquote).tokens, key)}</blockquote>);
        break;
      case "hr":
        out.push(<hr key={key} />);
        break;
      case "text": {
        const text = token as Tokens.Text;
        out.push(<p key={key}>{text.tokens ? renderInline(text.tokens, key) : text.text}</p>);
        break;
      }
      default:
        // code blocks, tables, raw html: shown as their literal text.
        out.push(
          <p key={key} className="whitespace-pre-line">
            {"text" in token && typeof token.text === "string" ? token.text : "raw" in token ? String(token.raw) : ""}
          </p>,
        );
    }
  });
  return out;
}

function renderListItem(item: Tokens.ListItem, key: string): ReactNode {
  // A tight list item holds `text` tokens; a loose one holds paragraphs.
  if (item.tokens.length === 1 && item.tokens[0]!.type === "text") {
    const only = item.tokens[0] as Tokens.Text;
    return only.tokens ? renderInline(only.tokens, key) : only.text;
  }
  return renderBlocks(item.tokens, key);
}

/** The classes every rendered description shares, so a list or heading looks the same everywhere. */
export const RICH_TEXT_CLASSES =
  "k-rich-text flex flex-col break-words [&_h3]:text-[17px] [&_h3]:font-bold [&_h3]:tracking-[-0.01em] [&_h3]:text-[var(--color-text)] [&_h4]:text-[15px] [&_h4]:font-bold [&_h4]:text-[var(--color-text)] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mt-1 [&_strong]:font-bold [&_strong]:text-[var(--color-text)] [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--color-border)] [&_blockquote]:pl-3";

/**
 * A host's long-form text, formatted. Renders nothing for empty text.
 * `className` sets the size and colour; spacing and list styling come from
 * RICH_TEXT_CLASSES.
 */
export function RichText({
  source,
  className,
  compact = false,
}: {
  source: string | null | undefined;
  className?: string;
  /** Tighter paragraph spacing, for a description under an option's name. */
  compact?: boolean;
}) {
  if (!source || source.trim() === "") return null;
  return (
    <div className={`${RICH_TEXT_CLASSES} ${compact ? "gap-1.5" : "gap-3"} ${className ?? ""}`}>
      {renderBlocks(lex(source), "rt")}
    </div>
  );
}
