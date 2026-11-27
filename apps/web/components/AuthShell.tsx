import { Illustration, type IllustrationName, KolektoLogo } from "@kolekto/ui";
import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Sign-in and sign-up layout (brand guide 7.2). From md up: a brand panel on
 * the left (Gather pattern + one line of the brand's voice) and the form on
 * the right. On a phone: the logo and the form only, nothing to scroll past.
 */
export function AuthShell({
  title,
  description,
  illustration,
  children,
}: {
  title: string;
  description?: string;
  illustration?: IllustrationName;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="k-pattern-emerald relative hidden flex-col justify-between p-10 text-white md:flex">
        <Link href="/" className="self-start rounded-[var(--radius-sm)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]">
          <KolektoLogo size={36} tone="reversed" />
        </Link>
        <div className="max-w-sm">
          <p className="text-[44px] font-extrabold leading-[1] tracking-[-0.045em]">
            Together,
            <br />
            it adds up.
          </p>
          <p className="mt-5 text-lg leading-relaxed text-[var(--color-success-bg)]">
            Every contribution is received, recorded and accounted for. Nobody has to chase screenshots again.
          </p>
        </div>
        <p className="text-sm text-[var(--color-success-bg)]">For associations, churches, alumni, cooperatives and families.</p>
      </aside>

      <main className="flex flex-col items-center justify-center gap-8 px-6 py-12">
        <Link href="/" className="rounded-[var(--radius-sm)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] md:hidden">
          <KolektoLogo size={32} />
        </Link>
        {illustration && <Illustration name={illustration} width={140} />}
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[var(--color-text)]">{title}</h1>
          {description && <p className="max-w-sm text-sm text-[var(--color-text-muted)]">{description}</p>}
        </div>
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
