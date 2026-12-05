"use client";

import { TextField, type TextFieldProps } from "@kolekto/ui";
import { useState } from "react";
import { digitsOnly, integerProblem, type IntegerRange } from "./numeric-input.ts";

/**
 * A whole-number field: stock, a per-person limit, a count.
 *
 * Only digits ever reach the value — typed, pasted or autofilled — and the
 * field says so when something else was dropped, rather than leaving a
 * letter to vanish silently. Out-of-range values are shown beside the field
 * once it has been left (or straight away if the parent passes `error`).
 */
export type IntegerFieldProps = Omit<
  TextFieldProps,
  "value" | "onChange" | "type" | "inputMode" | "pattern" | "defaultValue" | "min" | "max"
> & {
  value: string;
  onValueChange: (value: string) => void;
  range: IntegerRange;
};

export function IntegerField({ value, onValueChange, range, error, onBlur, required, ...rest }: IntegerFieldProps) {
  const [touched, setTouched] = useState(false);
  const [rejected, setRejected] = useState(false);

  const problem = touched ? integerProblem(value, range, { required: Boolean(required) }) : undefined;
  const shown = error ?? (rejected ? "Numbers only — letters and symbols can't go here." : problem);

  return (
    <TextField
      {...rest}
      required={required}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      value={value}
      {...(shown ? { error: shown } : {})}
      onChange={(event) => {
        const next = digitsOnly(event.target.value);
        setRejected(next.rejected);
        if (next.value !== value) onValueChange(next.value);
      }}
      onBlur={(event) => {
        setTouched(true);
        setRejected(false);
        onBlur?.(event);
      }}
    />
  );
}
