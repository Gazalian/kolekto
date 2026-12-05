import { buttonClasses, CountDots, KolektoLogo, KolektoMark, Money, Perforation } from "@kolekto/ui";
import { BadgeCheck, FileCheck2, Link2, Lock, ReceiptText, Share2, Users } from "lucide-react";
import Link from "next/link";
import type { CSSProperties } from "react";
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
  { icon: BadgeCheck, label: "Verified communities", body: "Kolekto checks who runs a community before its page says so." },
  { icon: ReceiptText, label: "A receipt for every payment", body: "Each contributor gets a reference and a receipt they can keep." },
  { icon: FileCheck2, label: "A record the community owns", body: "Officers see every naira in, every fee and every withdrawal." },
];

export default async function HomePage() {
  const user = await getCurrentUser();

  return (
    <div className="flex min-h-screen flex-col bg-[var(--color-bg)]">
      {/* Hero on ink: the brand's evergreen ground with the Gather pattern. */}
      <div className="relative isolate overflow-hidden bg-[var(--color-ink)] text-[var(--color-on-ink)]">
        <div aria-hidden="true" className="k-ink-pattern absolute inset-0 -z-10 opacity-60 [mask-image:linear-gradient(to_bottom,#000_30%,transparent)]" />
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
          <KolektoLogo size={32} />
          {!user && (
            <Link
              href="/signup"
              className="inline-flex h-9 items-center rounded-[var(--radius-pill)] px-4 text-sm font-semibold text-[var(--color-on-ink)] transition-colors hover:bg-[var(--color-ink-raised)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
            >
              Create an account
            </Link>
          )}
        </header>

        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-16 pt-8 sm:px-8 md:grid-cols-[1.05fr_1fr] md:pb-24 md:pt-14">
          <div className="k-rise flex flex-col gap-6">
            <p className="inline-flex items-center gap-2 self-start rounded-[var(--radius-pill)] border border-[var(--color-ink-line)] bg-[var(--color-ink-raised)] px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--color-on-ink-muted)]">
              <span aria-hidden="true" className="h-[5px] w-4 -rotate-45 rounded-full bg-[var(--color-accent)]" />
              Community money, on the record
            </p>
            <h1 className="text-[46px] font-extrabold leading-[0.98] tracking-[-0.05em] text-[var(--color-on-ink)] sm:text-[68px]">
              Together,
              <br />
              it adds{" "}
              <span className="relative inline-block">
                up.
                <span aria-hidden="true" className="absolute -bottom-1 left-0 h-[7px] w-full -rotate-2 rounded-full bg-[var(--color-accent)]" />
              </span>
            </h1>
            <p className="max-w-md text-lg leading-relaxed text-[var(--color-on-ink-muted)]">
              Collect money from your community and keep one record everyone can see. No more chasing screenshots.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href={user ? "/communities" : "/login"}
                className="inline-flex h-12 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--color-primary)] px-7 text-[15px] font-bold text-[var(--color-primary-fg)] shadow-[var(--shadow-md)] hover:bg-[var(--color-primary-strong)] transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]"
              >
                {user ? "Go to your communities" : "Sign in"}
              </Link>
              <span className="text-sm text-[var(--color-on-ink-muted)]">For associations, churches, alumni, cooperatives and families.</span>
            </div>
          </div>

          {/* A sample collection, drawn with the product's own pieces. Illustrative only. */}
          <div aria-hidden="true" className="k-rise relative mx-auto w-full max-w-[400px]" style={{ "--k-i": 2 } as CSSProperties}>
            <div className="absolute -right-4 -top-4 h-24 w-24 rotate-12 rounded-[28px] bg-[var(--color-accent)] opacity-90" />
            <div className="relative rounded-[28px] bg-[var(--color-surface)] p-5 text-[var(--color-text)] shadow-[var(--shadow-lg)] sm:p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[var(--color-success-bg)] text-sm font-extrabold text-[var(--color-primary-strong)]">
                  UE
                </span>
                <div className="min-w-0">
                  <p className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.1em] text-[var(--color-text-muted)]">Example · Dues</p>
                  <p className="truncate text-[17px] font-extrabold tracking-[-0.02em]">Estate dues, March</p>
                </div>
              </div>
              <div className="mt-5 flex items-end justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-[var(--color-text-muted)]">Collected</p>
                  <p className="text-[var(--color-primary-strong)]">
                    <Money value="₦710,000" size="xl" weight="extrabold" />
                  </p>
                </div>
                <p className="pb-1.5 font-mono text-xs text-[var(--color-text-muted)]">142 of 180</p>
              </div>
              <CountDots filled={142} total={180} max={45} label="" className="mt-4" />
              <Perforation ground="var(--color-ink)" className="-mx-5 my-4 sm:-mx-6" />
              <ul className="flex flex-col gap-2.5 text-sm">
                {[
                  ["Adaeze O.", "₦5,000", "2 min ago"],
                  ["Tunde B.", "₦5,000", "18 min ago"],
                ].map(([name, amount, when]) => (
                  <li key={name} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--color-accent-bg)] text-[10px] font-extrabold text-[var(--color-accent-text)]">
                        {name!.slice(0, 1)}
                      </span>
                      <span className="font-bold">{name}</span>
                      <span className="font-mono text-[11px] text-[var(--color-text-faint)]">{when}</span>
                    </span>
                    <span className="font-bold tabular-nums">{amount}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      </div>

      <main className="flex-1">
        <section aria-labelledby="how" className="mx-auto w-full max-w-6xl px-5 py-16 sm:px-8">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--color-accent-text)]">Three steps</p>
          <h2 id="how" className="mt-2 text-[30px] font-extrabold tracking-[-0.035em] text-[var(--color-text)] sm:text-[38px]">
            How it works
          </h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-3">
            {STEPS.map((step, i) => (
              <li
                key={step.title}
                className="k-lift relative flex flex-col gap-3 overflow-hidden rounded-[var(--radius-xl)] border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-sm)]"
              >
                <span aria-hidden="true" className="absolute -right-2 -top-6 font-mono text-[96px] font-bold leading-none text-[var(--color-surface-sunken)]">
                  {i + 1}
                </span>
                <span className="relative flex h-12 w-12 items-center justify-center rounded-[16px] bg-[var(--color-primary)] text-[var(--color-primary-fg)]">
                  <step.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="relative mt-2 text-lg font-extrabold tracking-[-0.02em] text-[var(--color-text)]">{step.title}</span>
                <span className="relative text-[15px] leading-6 text-[var(--color-text-muted)]">{step.body}</span>
              </li>
            ))}
          </ol>
        </section>

        <section aria-label="Why communities trust Kolekto" className="mx-auto w-full max-w-6xl px-5 pb-16 sm:px-8">
          <ul className="grid gap-4 rounded-[28px] bg-[var(--color-surface-sunken)] p-4 sm:grid-cols-3 sm:p-6">
            {TRUST.map((t) => (
              <li key={t.label} className="flex gap-3 rounded-[var(--radius-lg)] p-2">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--color-success-bg)] text-[var(--color-success-text)]">
                  <t.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-[15px] font-bold text-[var(--color-text)]">{t.label}</span>
                  <span className="text-sm leading-5 text-[var(--color-text-muted)]">{t.body}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-6 flex items-center justify-center gap-1.5 text-xs font-medium text-[var(--color-text-muted)]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Kolekto never asks for your card PIN or your bank password.
          </p>
        </section>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-surface)]">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 sm:px-8">
          <span className="inline-flex items-center gap-3">
            <KolektoMark size={36} title="" />
            <span className="text-lg font-bold text-[var(--color-primary-strong)]">Every contribution counts.</span>
          </span>
          <span className="text-sm text-[var(--color-text-muted)]">© Kolekto</span>
        </div>
      </footer>
    </div>
  );
}
