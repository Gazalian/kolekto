"use client";

import { RichTextField } from "../../../../components/RichTextField.tsx";

/**
 * A fundraiser's story (§5/§19) — three guided prompts rather than one blank
 * description textarea, so a campaign reads as a campaign rather than "fixed
 * collection + description + target field" (the previous experience's own
 * shape, described verbatim in the milestone brief).
 *
 * Structure kept from the legacy fundraising wizard (see the audit doc,
 * docs/history/2026-09-21-…), because it produced a more readable page than
 * one free-text box: what it is for, why it matters, what it funds.
 *
 * Each prompt is the same rich-text editor every other description uses
 * (components/RichTextField.tsx): full width, room to write, formatting and
 * links. 2000 characters each, the limit `app.set_collection_story` holds.
 */
export interface StoryDraft {
  what: string;
  why: string;
  impact: string;
}

export function emptyStory(): StoryDraft {
  return { what: "", why: "", impact: "" };
}

/** The story columns' limit (app.set_collection_story). */
export const STORY_MAX_LENGTH = 2000;

export function StoryEditor({
  story,
  onChange,
  disabled = false,
}: {
  story: StoryDraft;
  onChange: (story: StoryDraft) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <RichTextField
        label="What is this for?"
        hint="Clearly explain what you are raising money for and how it will be used."
        placeholder="We are raising funds to rebuild the health post on Sobi Road…"
        value={story.what}
        maxLength={STORY_MAX_LENGTH}
        disabled={disabled}
        onChange={(what) => onChange({ ...story, what })}
      />
      <RichTextField
        label="Why does this matter?"
        hint="The reason behind it — donors give to causes they understand."
        placeholder="The nearest clinic is now forty minutes away, and it is the only one for six streets…"
        value={story.why}
        maxLength={STORY_MAX_LENGTH}
        disabled={disabled}
        onChange={(why) => onChange({ ...story, why })}
      />
      <RichTextField
        label="What will donations fund?"
        hint="Concrete outcomes a donor can expect — a list works well here."
        placeholder="₦500,000 roofs the building, ₦1,200,000 fits it out, ₦2,000,000 staffs it for a year…"
        value={story.impact}
        maxLength={STORY_MAX_LENGTH}
        disabled={disabled}
        onChange={(impact) => onChange({ ...story, impact })}
      />
      <p className="text-xs text-[var(--color-text-muted)]">
        All optional, but a campaign with a clear story reads as a campaign rather than a generic collection.
      </p>
    </div>
  );
}
