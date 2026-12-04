"use client";

import { Markdown } from "@tiptap/markdown";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  Bold,
  Heading2,
  Italic,
  Link2,
  Link2Off,
  List,
  ListOrdered,
  Strikethrough,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { safeHref } from "../lib/rich-text.tsx";

/**
 * The one editor for every long-form field a host fills in: a collection's
 * description, a fundraiser's story, an option's or item's description.
 *
 * It edits the same text the field always held, as Markdown (see
 * lib/rich-text.tsx for why, and for how it is rendered safely). A
 * description saved as plain text opens as plain text, line breaks kept, and
 * is saved back unchanged unless the host changes it.
 *
 * Formatting: bold, italic, strikethrough, a sub-heading, bullet and numbered
 * lists, links. Keyboard shortcuts are tiptap's (Ctrl/⌘+B, I, Shift+S, …), and
 * Markdown typed by hand ("- ", "1. ", "**") becomes formatting as you type.
 * A pasted address becomes a link on its own.
 *
 * Links are limited to http, https and mailto, here and again when rendered.
 */

export interface RichTextFieldProps {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  /** Markdown, or legacy plain text. */
  value: string;
  onChange: (value: string) => void;
  /** The column's limit, counted on what is stored (formatting marks included). */
  maxLength?: number | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  /** "compact" for a short description inside a list of options. */
  size?: "regular" | "compact" | undefined;
  /** Whether sub-headings are offered. Off for short descriptions. */
  allowHeadings?: boolean | undefined;
  onBlur?: (() => void) | undefined;
}

function ToolbarButton({
  label,
  active,
  disabled,
  onClick,
  children,
}: {
  label: string;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active ?? undefined}
      disabled={disabled}
      // Keep the selection in the editor: a mousedown on a button would blur it.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] transition-colors focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-40 ${
        active
          ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
          : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-sunken)] hover:text-[var(--color-text)]"
      }`}
    >
      {children}
    </button>
  );
}

function useToolbarState(editor: Editor | null) {
  return useEditorState({
    editor,
    selector: ({ editor: current }) =>
      current
        ? {
            bold: current.isActive("bold"),
            italic: current.isActive("italic"),
            strike: current.isActive("strike"),
            heading: current.isActive("heading"),
            bulletList: current.isActive("bulletList"),
            orderedList: current.isActive("orderedList"),
            link: current.isActive("link"),
            href: (current.getAttributes("link").href as string | undefined) ?? "",
          }
        : null,
  });
}

export function RichTextField({
  label,
  hint,
  error,
  value,
  onChange,
  maxLength,
  placeholder,
  disabled = false,
  required = false,
  size = "regular",
  allowHeadings = true,
  onBlur,
}: RichTextFieldProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  // The last value this editor emitted, so a parent re-render with that same
  // value does not reset the document (and the cursor) underneath the host.
  const emitted = useRef(value);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);
  useEffect(() => {
    onChangeRef.current = onChange;
    onBlurRef.current = onBlur;
  });

  const editor = useEditor({
    // Next renders this on the server first; the editor mounts in the browser.
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: allowHeadings ? { levels: [2] } : false,
        code: false,
        codeBlock: false,
        blockquote: false,
        horizontalRule: false,
        underline: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          defaultProtocol: "https",
          protocols: ["http", "https", "mailto"],
          isAllowedUri: (url) => safeHref(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`) !== null,
          HTMLAttributes: { rel: "noopener noreferrer nofollow ugc", target: "_blank" },
        },
      }),
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
    ],
    content: value,
    contentType: "markdown",
    editorProps: {
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-labelledby": labelId,
        ...(describedBy ? { "aria-describedby": describedBy } : {}),
        ...(error ? { "aria-invalid": "true" } : {}),
        ...(required ? { "aria-required": "true" } : {}),
        ...(placeholder ? { "data-placeholder": placeholder } : {}),
        class: `k-rich-editor prose-none w-full max-w-none px-3.5 py-3 text-[15px] leading-6 text-[var(--color-text)] outline-none ${
          size === "compact" ? "min-h-[88px]" : "min-h-[168px]"
        }`,
      },
    },
    onUpdate: ({ editor: current }) => {
      const next = current.isEmpty ? "" : current.getMarkdown().trim();
      emitted.current = next;
      onChangeRef.current(next);
    },
    onBlur: () => onBlurRef.current?.(),
  });

  // A value changed from outside (a reset, a reload of the draft): show it.
  useEffect(() => {
    if (!editor || value === emitted.current) return;
    emitted.current = value;
    editor.commands.setContent(value, { contentType: "markdown", emitUpdate: false });
  }, [editor, value]);

  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  const state = useToolbarState(editor);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);

  function openLink(): void {
    setLinkDraft(state?.href ?? "");
    setLinkError(null);
    setLinkOpen(true);
  }

  function applyLink(): void {
    if (!editor) return;
    const raw = linkDraft.trim();
    if (raw === "") {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      setLinkOpen(false);
      return;
    }
    const withProtocol = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : raw.includes("@") && !raw.includes("/") ? `mailto:${raw}` : `https://${raw}`;
    const href = safeHref(withProtocol);
    if (!href) {
      setLinkError("Use a web address (https://…) or an email address.");
      return;
    }
    const chain = editor.chain().focus().extendMarkRange("link");
    if (editor.state.selection.empty && !editor.isActive("link")) {
      // Nothing selected: insert the address itself as the link text.
      chain.insertContent({ type: "text", text: raw, marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      chain.setLink({ href }).run();
    }
    setLinkOpen(false);
  }

  const length = value.length;
  const over = maxLength !== undefined && length > maxLength;

  return (
    <div className="flex w-full min-w-0 flex-col gap-1.5">
      <span id={labelId} className="text-sm font-semibold text-[var(--color-text)]">
        {label}
        {required && (
          <span aria-hidden="true" className="ml-0.5 text-[var(--color-danger)]">
            *
          </span>
        )}
      </span>

      <div
        className={`w-full overflow-hidden rounded-[var(--radius-md)] border bg-[var(--color-surface)] transition-[border-color,box-shadow] focus-within:[box-shadow:var(--focus-ring)] ${
          error || over ? "border-[var(--color-danger)]" : "border-[var(--color-border-strong,var(--color-border))]"
        } ${disabled ? "opacity-60" : ""}`}
      >
        <div
          role="toolbar"
          aria-label={`Formatting for ${label}`}
          className="flex flex-wrap items-center gap-0.5 border-b border-[var(--color-border)] bg-[var(--color-surface-sunken)] px-1.5 py-1"
        >
          <ToolbarButton label="Bold" active={state?.bold} disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleBold().run()}>
            <Bold className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Italic" active={state?.italic} disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleItalic().run()}>
            <Italic className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Strikethrough" active={state?.strike} disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleStrike().run()}>
            <Strikethrough className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          {allowHeadings && (
            <ToolbarButton
              label="Sub-heading"
              active={state?.heading}
              disabled={disabled || !editor}
              onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
            >
              <Heading2 className="h-4 w-4" aria-hidden="true" />
            </ToolbarButton>
          )}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-[var(--color-border)]" />
          <ToolbarButton label="Bulleted list" active={state?.bulletList} disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleBulletList().run()}>
            <List className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Numbered list" active={state?.orderedList} disabled={disabled || !editor} onClick={() => editor?.chain().focus().toggleOrderedList().run()}>
            <ListOrdered className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-[var(--color-border)]" />
          <ToolbarButton label={state?.link ? "Edit link" : "Add link"} active={state?.link || linkOpen} disabled={disabled || !editor} onClick={openLink}>
            <Link2 className="h-4 w-4" aria-hidden="true" />
          </ToolbarButton>
          {state?.link && (
            <ToolbarButton
              label="Remove link"
              disabled={disabled || !editor}
              onClick={() => editor?.chain().focus().extendMarkRange("link").unsetLink().run()}
            >
              <Link2Off className="h-4 w-4" aria-hidden="true" />
            </ToolbarButton>
          )}
        </div>

        {linkOpen && (
          <div className="flex flex-col gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2.5 sm:flex-row sm:items-center">
            <label className="sr-only" htmlFor={`${id}-link`}>
              Link address
            </label>
            <input
              id={`${id}-link`}
              type="url"
              inputMode="url"
              autoFocus
              placeholder="https://example.com or name@example.com"
              value={linkDraft}
              onChange={(event) => {
                setLinkDraft(event.target.value);
                setLinkError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyLink();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setLinkOpen(false);
                  editor?.commands.focus();
                }
              }}
              aria-invalid={Boolean(linkError) || undefined}
              className="h-9 min-w-0 flex-1 rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 text-sm text-[var(--color-text)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={applyLink}
                className="h-9 rounded-[var(--radius-pill)] bg-[var(--color-primary)] px-3.5 text-sm font-semibold text-[var(--color-primary-fg)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {linkDraft.trim() === "" && state?.link ? "Remove" : "Apply"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLinkOpen(false);
                  editor?.commands.focus();
                }}
                className="h-9 rounded-[var(--radius-pill)] px-3 text-sm font-semibold text-[var(--color-text-muted)] hover:bg-[var(--color-surface-sunken)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
              >
                Cancel
              </button>
            </div>
            {linkError && (
              <p role="alert" className="text-xs font-medium text-[var(--color-danger)] sm:basis-full">
                {linkError}
              </p>
            )}
          </div>
        )}

        {/* Until the editor mounts in the browser, the stored text is shown
            as it is, so nothing jumps or appears empty on a slow device. */}
        {editor ? (
          <EditorContent editor={editor} />
        ) : (
          <div
            aria-hidden="true"
            className={`whitespace-pre-line px-3.5 py-3 text-[15px] leading-6 text-[var(--color-text-muted)] ${
              size === "compact" ? "min-h-[88px]" : "min-h-[168px]"
            }`}
          >
            {value || placeholder}
          </div>
        )}
      </div>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {error ? (
            <p id={`${id}-error`} role="alert" className="text-xs font-medium text-[var(--color-danger)]">
              {error}
            </p>
          ) : hint ? (
            <p id={`${id}-hint`} className="text-xs text-[var(--color-text-muted)]">
              {hint}
            </p>
          ) : null}
        </div>
        {maxLength !== undefined && (
          <p
            className={`shrink-0 text-xs tabular-nums ${over ? "font-semibold text-[var(--color-danger)]" : "text-[var(--color-text-faint,var(--color-text-muted))]"}`}
            aria-live={over ? "polite" : undefined}
          >
            {over ? `${length - maxLength} over the ${maxLength.toLocaleString("en-NG")} limit` : `${length.toLocaleString("en-NG")} / ${maxLength.toLocaleString("en-NG")}`}
          </p>
        )}
      </div>
    </div>
  );
}
