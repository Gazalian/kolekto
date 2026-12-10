"use client";

import { Button, CheckboxField, SelectField, TextField } from "@kolekto/ui";
import { Plus, Trash2 } from "lucide-react";

/**
 * The collection's own questions (PRD 4.3) — a house number, a shirt size, a
 * dietary requirement.
 *
 * Deliberately separate from the contributor's payment contact details, which
 * are the same three fields on every collection and are not configurable. The
 * previous system mixed the two into one structure, and organisers ended up
 * re-asking for a name and phone number inside their custom fields.
 */
export interface QuestionDraft {
  key: string;
  label: string;
  type: "text" | "number" | "single_select" | "date";
  options: string;
  required: boolean;
}

export function emptyQuestion(): QuestionDraft {
  return { key: "", label: "", type: "text", options: "", required: false };
}

/**
 * The key a new question's answers are stored under, made from its label.
 *
 * Applied when the list is saved (questionsToFields), never as the label is
 * typed: deriving it on the first keystroke stored "h" for "House number",
 * and a second question starting with the same letter then failed to save
 * (DUPLICATE_FIELD_KEY). A question that already has a key keeps it, so
 * renaming one later never changes what its answers are stored against.
 */
export function keyFromLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^([^a-z])/, "q_$1")
    .slice(0, 39);
}

export function QuestionsEditor({
  questions,
  onChange,
  disabled = false,
  lockedKeys = [],
}: {
  questions: QuestionDraft[];
  onChange: (questions: QuestionDraft[]) => void;
  disabled?: boolean;
  /**
   * Keys already published (20261213100000). Their answer type is fixed, and a
   * question added beside them must be optional: people have already paid
   * without answering it. The database enforces both.
   */
  lockedKeys?: readonly string[];
}) {
  const published = lockedKeys.length > 0;
  function update(index: number, patch: Partial<QuestionDraft>): void {
    onChange(questions.map((question, i) => (i === index ? { ...question, ...patch } : question)));
  }

  return (
    <div className="flex flex-col gap-4">
      {questions.length === 0 && (
        <p className="text-sm text-[var(--color-text-muted)]">
          No extra questions. Contributors will be asked for their name and contact details only.
        </p>
      )}

      {questions.map((question, index) => (
        <div key={index} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--color-border)] p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label="Question"
              placeholder="e.g. House number"
              value={question.label}
              disabled={disabled}
              onChange={(event) =>
                update(index, { label: event.target.value })
              }
            />
            <SelectField
              label="Answer type"
              value={question.type}
              disabled={disabled || lockedKeys.includes(question.key)}
              {...(lockedKeys.includes(question.key)
                ? { hint: "Fixed: answers are already stored as this type." }
                : {})}
              onChange={(event) => update(index, { type: event.target.value as QuestionDraft["type"] })}
            >
              <option value="text">Text</option>
              <option value="number">Number</option>
              <option value="single_select">Choose one</option>
              <option value="date">Date</option>
            </SelectField>
          </div>

          {question.type === "single_select" && (
            <TextField
              label="Options"
              hint="Separate each option with a comma."
              placeholder="100, 200, 300"
              value={question.options}
              disabled={disabled}
              onChange={(event) => update(index, { options: event.target.value })}
            />
          )}

          <CheckboxField
            label="Required"
            checked={question.required}
            disabled={disabled || (published && !lockedKeys.includes(question.key) && !question.required)}
            {...(published && !lockedKeys.includes(question.key)
              ? { hint: "A question added after publishing is optional — people have already paid without it." }
              : {})}
            onChange={(event) => update(index, { required: event.target.checked })}
          />

          {!disabled && (
            <button
              type="button"
              className="self-start text-xs font-medium text-[var(--color-danger)] hover:underline"
              onClick={() => onChange(questions.filter((_, i) => i !== index))}
            >
              <Trash2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
              Remove question
            </button>
          )}
        </div>
      ))}

      {!disabled && questions.length < 10 && (
        <Button type="button" variant="secondary" size="sm" onClick={() => onChange([...questions, emptyQuestion()])}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add a question
        </Button>
      )}
    </div>
  );
}

/** Turns the editor's drafts into what `setCollectionFieldsSchema` expects. */
export function questionsToFields(questions: QuestionDraft[]) {
  const used = new Set(questions.map((question) => question.key).filter((key) => key !== ""));
  return questions
    .filter((question) => question.label.trim() !== "")
    .map((question, index) => ({
      key: question.key || uniqueKey(keyFromLabel(question.label), used),
      label: question.label.trim(),
      type: question.type,
      ...(question.type === "single_select"
        ? {
            options: question.options
              .split(",")
              .map((option) => option.trim())
              .filter((option) => option !== ""),
          }
        : {}),
      required: question.required,
      sortOrder: index,
    }));
}

/** `base`, or `base_2`, `base_3`… — whichever no other question in the list holds. Claims it in `used`. */
function uniqueKey(base: string, used: Set<string>): string {
  const root = base || "question";
  let key = root;
  for (let n = 2; used.has(key); n += 1) key = `${root.slice(0, 39 - `_${n}`.length)}_${n}`;
  used.add(key);
  return key;
}
