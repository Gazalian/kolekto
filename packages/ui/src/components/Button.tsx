import { type ButtonHTMLAttributes, forwardRef } from "react";
import { cn } from "../cn.ts";
import { SpinnerGlyph } from "./States.tsx";

/*
 * Buttons (Brand Book "Corner radius": pill for buttons; brand guide 5.1).
 *   primary       the one main action on a screen ("Pay ₦15,000", "Publish")
 *   secondary     everything else
 *   ghost         toolbar and low-priority actions ("Do this later")
 *   danger        irreversible; always inside a confirm dialog
 *   danger-ghost  trash icons in editors
 *   link          inline actions inside a sentence
 * Labels start with a verb, sentence case. A disabled button gets a reason
 * nearby, in words.
 */
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost" | "link";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Verb in progress shown while loading ("Paying…"). Keeps the button's width steady. */
  loadingText?: string;
  /** Full width on phones (contributor pay button). */
  block?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[var(--color-primary)] text-[var(--color-primary-fg)] border-transparent hover:bg-[var(--color-primary-strong)] active:bg-[var(--color-primary-strong)] active:shadow-[inset_0_1px_0_rgb(0_0_0/0.15)]",
  secondary:
    "bg-[var(--color-surface)] text-[var(--color-text)] border-[var(--color-border-strong)] hover:bg-[var(--color-surface-hover)] active:bg-[var(--color-surface-sunken)]",
  ghost:
    "bg-transparent text-[var(--color-text-muted)] border-transparent hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]",
  danger:
    "bg-[var(--color-danger)] text-white border-transparent hover:brightness-[.92] active:brightness-[.88]",
  "danger-ghost":
    "bg-transparent text-[var(--color-danger)] border-transparent hover:bg-[var(--color-danger-bg)]",
  link:
    "h-auto border-transparent bg-transparent p-0 text-[var(--color-primary)] underline-offset-4 hover:underline hover:text-[var(--color-primary-strong)]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3.5 text-sm gap-1.5",
  md: "h-10 px-5 text-sm gap-2",
  lg: "h-12 px-6 text-base gap-2",
};

const BASE =
  "inline-flex items-center justify-center whitespace-nowrap rounded-[var(--radius-pill)] border font-semibold " +
  "transition-[background-color,color,box-shadow,filter] duration-[var(--duration-fast)] ease-[var(--ease-standard)] " +
  "focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] " +
  "disabled:opacity-50 disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:cursor-not-allowed";

/**
 * The button look for something that is a link (fixes nesting a <button>
 * inside a <Link>, an invalid interactive-in-interactive). Use on <a>/<Link>:
 *   <Link href="/login" className={buttonClasses({ size: "lg" })}>Sign in</Link>
 */
export function buttonClasses({
  variant = "primary",
  size = "md",
  block = false,
  className,
}: {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  block?: boolean | undefined;
  className?: string | undefined;
} = {}): string {
  return cn(
    BASE,
    VARIANT_CLASSES[variant],
    variant === "link" ? "text-sm" : SIZE_CLASSES[size],
    block && "w-full sm:w-auto",
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "primary", size = "md", loading = false, loadingText, block = false, disabled, children, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      className={buttonClasses({ variant, size, block, className })}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <SpinnerGlyph className="h-4 w-4" />}
      {loading && loadingText ? loadingText : children}
    </button>
  );
});
