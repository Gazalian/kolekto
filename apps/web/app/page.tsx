import { buttonClasses, Illustration, KolektoLogo, KolektoMark } from "@kolekto/ui";
import { BadgeCheck, FileCheck2, Link2, ReceiptText, Share2, Users } from "lucide-react";
import Link from "next/link";
import { getCurrentUser } from "../lib/auth.ts";

/*
 * Landing page (brand guide 7.1). Most people arrive from a WhatsApp link on a
 * phone, so it is short, readable outdoors and has one main action.
 * Exactly one "Sign in" link (tests/e2e/protected-routes.spec.ts).
 */
const STEPS = [
  { icon: Link2, title: "Create a collection", body: "Dues, a contribution, an event or a fundraiser. Set the amount once." },
  { icon: Share2, title: "Share the link", body: "Post it in your group chat. People pay by card, transfer or USSD." },
  { icon: Users, title: "See who has paid", body: "Every payment lands on one record the whole group can trust." },
];

const TRUST = [
  { icon: BadgeCheck, label: "Verified communities" },
  { icon: ReceiptText, label: "A receipt for every payment" },
  { icon: FileCheck2, label: "A record the community owns" },
];

export default async function HomePage() {
  const user = await getCurrentUser();

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 py-5 sm:px-8">
        <KolektoLogo size={32} />
        {!user && (
          <Link href="/signup" className={buttonClasses({ variant: "ghost", size: "sm" })}>
            Create an account
          </Link>
        )}
      </header>

      <main className="flex-1">
        <section className="mx-auto grid w-full max-w-5xl items-center gap-10 px-5 pb-12 pt-6 sm:px-8 md:grid-cols-[1.1fr_1fr] md:pt-12">
          <div className="flex flex-col gap-6">
            <h1 className="text-[40px] font-extrabold leading-[1.02] tracking-[-0.045em] text-[var(--color-primary-strong)] sm:text-[56px]">
              Together,
              <br />
              it adds up.
            </h1>
            <p className="max-w-md text-lg leading-relaxed text-[var(--color-text)]">
              Collect money from your community and keep one record everyone can see. No more chasing screenshots.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Link href={user ? "/communities" : "/login"} className={buttonClasses({ size: "lg" })}>
                {user ? "Go to your communities" : "Sign in"}
              </Link>
              <span className="text-sm text-[var(--color-text-muted)]">For associations, churches, alumni, cooperatives and families.</span>
            </div>
          </div>
          <div className="flex justify-center">
            <Illustration name="hero" width={420} className="h-auto w-full max-w-[420px]" />
          </div>
        </section>

        <section aria-labelledby="how" className="border-y border-[var(--color-border)] bg-[var(--color-surface)]">
          <div className="mx-auto w-full max-w-5xl px-5 py-12 sm:px-8">
            <h2 id="how" className="text-2xl font-bold tracking-[-0.02em] text-[var(--color-primary-strong)]">
              How it works
            </h2>
            <ol className="mt-6 grid gap-4 sm:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="flex flex-col gap-3 rounded-[var(--radius-lg)] bg-[var(--color-bg)] p-5">
                  <span className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
                      <step.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="font-mono text-sm text-[var(--color-text-muted)]">0{i + 1}</span>
                  </span>
                  <span className="text-lg font-bold text-[var(--color-text)]">{step.title}</span>
                  <span className="text-[15px] leading-6 text-[var(--color-text-muted)]">{step.body}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-label="Why communities trust Kolekto" className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8">
          <ul className="flex flex-wrap gap-x-8 gap-y-3">
            {TRUST.map((t) => (
              <li key={t.label} className="flex items-center gap-2 text-[15px] font-medium text-[var(--color-text)]">
                <t.icon className="h-5 w-5 text-[var(--color-primary)]" aria-hidden="true" />
                {t.label}
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="k-pattern-emerald">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-white sm:px-8">
          <span className="inline-flex items-center gap-3">
            <KolektoMark size={36} tone="reversed" title="" />
            <span className="text-lg font-bold">Every contribution counts.</span>
          </span>
          <span className="text-sm text-[var(--color-success-bg)]">© Kolekto</span>
        </div>
      </footer>
    </div>
  );
}
