"use client";

import { Medallion, type MedallionTone } from "@kolekto/ui";
import { ChevronDown } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

export interface ProfileSectionItem {
  /** Also the URL hash: /account#payout-accounts opens that section. */
  id: string;
  title: string;
  icon: ReactNode;
  tone: MedallionTone;
  /** One line under the title while the section is closed on a phone. */
  summary: string;
  content: ReactNode;
}

/**
 * The profile's sections. Below `lg` they are an accordion — one open at a
 * time, all closed at first — so a phone shows the whole page as four short
 * rows. From `lg` up every section is an open card beside the "On this page"
 * nav, and the accordion buttons are not rendered visible.
 *
 * Closed sections stay mounted (only collapsed and `inert`), so a half-typed
 * form survives switching sections and nothing is fetched again on open.
 */
export function ProfileSections({ items }: { items: ProfileSectionItem[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const desktop = useMediaQuery("(min-width: 1024px)");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});
  const ids = items.map((item) => item.id).join(" ");

  // A link to one section (the money panel and the verification page link to
  // /account#payout-accounts) opens it, on arrival and on a later hash change.
  useEffect(() => {
    const known = ids.split(" ");
    const openFromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (known.includes(id)) setOpen(id);
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [ids]);

  function toggle(id: string) {
    const next = open === id ? null : id;
    setOpen(next);

    // Keep the address in step, so a reload or a shared link lands on the
    // same open section. replaceState does not fire hashchange.
    const url = `${window.location.pathname}${window.location.search}${next ? `#${next}` : ""}`;
    window.history.replaceState(window.history.state, "", url);

    if (!next) return;
    // The section closing above this one shrinks first; once it has, bring
    // this header to the top if it ended up off screen or low on it.
    window.setTimeout(
      () => {
        const el = sectionRefs.current[next];
        if (!el) return;
        const top = el.getBoundingClientRect().top;
        if (top < 64 || top > window.innerHeight * 0.45) {
          el.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
        }
      },
      reducedMotion ? 0 : 230,
    );
  }

  return (
    <div className="flex flex-col gap-3 lg:gap-6">
      {items.map((item, index) => {
        const isOpen = open === item.id;
        const shown = desktop || isOpen;
        return (
          <section
            key={item.id}
            id={item.id}
            ref={(el) => {
              sectionRefs.current[item.id] = el;
            }}
            style={{ "--k-i": index + 1 } as CSSProperties}
            className={`k-rise scroll-mt-20 overflow-hidden rounded-[var(--radius-xl)] border bg-[var(--color-surface)] transition-[border-color,box-shadow] duration-[var(--duration-base)] lg:border-[var(--color-border)] lg:shadow-[var(--shadow-sm)] ${
              isOpen ? "border-[var(--color-border-strong)] shadow-[var(--shadow-md)]" : "border-[var(--color-border)] shadow-[var(--shadow-sm)]"
            }`}
          >
            {/* Phones and tablets: the heading is the button. On lg the card's own heading shows instead. */}
            <h2 className="lg:hidden">
              <button
                type="button"
                id={`${item.id}-trigger`}
                aria-expanded={isOpen}
                aria-controls={`${item.id}-panel`}
                onClick={() => toggle(item.id)}
                className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-[var(--duration-fast)] active:bg-[var(--color-surface-hover)] focus-visible:shadow-[inset_0_0_0_2px_var(--color-primary)] focus-visible:outline-none sm:px-5"
              >
                <Medallion tone={item.tone} size="lg">
                  {item.icon}
                </Medallion>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-bold leading-6 tracking-[-0.01em] text-[var(--color-text)]">{item.title}</span>
                  <span className="block truncate text-[13px] leading-5 text-[var(--color-text-muted)]">{item.summary}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-[transform,background-color] duration-[var(--duration-base)] ease-[var(--ease-standard)] ${
                    isOpen ? "rotate-180 bg-[var(--color-success-bg)] text-[var(--color-primary)]" : "bg-[var(--color-surface-sunken)] text-[var(--color-text-muted)]"
                  }`}
                >
                  <ChevronDown className="h-4 w-4" />
                </span>
              </button>
            </h2>

            <div
              id={`${item.id}-panel`}
              role="region"
              aria-labelledby={`${item.id}-trigger`}
              inert={!shown}
              // visibility is in the transition so a closing panel stays drawn while it
              // shrinks, then is truly hidden (not just clipped) once closed.
              className={`grid transition-[grid-template-rows,visibility] duration-[var(--duration-base)] ease-[var(--ease-standard)] lg:visible lg:grid-rows-[1fr] ${
                isOpen ? "visible grid-rows-[1fr]" : "invisible grid-rows-[0fr]"
              }`}
            >
              <div className="min-h-0 overflow-hidden">
                <div className="border-t border-[var(--color-border)] px-4 pb-5 pt-4 sm:px-5 lg:border-t-0 lg:p-7">{item.content}</div>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** A media query as state. On the server, and during hydration, it reads false. */
function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
