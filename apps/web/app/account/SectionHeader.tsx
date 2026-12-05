import { Medallion, type MedallionTone } from "@kolekto/ui";
import type { ReactNode } from "react";

/**
 * The top of one profile card: an icon in a tinted circle, the title, one line
 * of description, and an optional badge.
 *
 * Below `lg` the profile is an accordion (ProfileSections.tsx) whose button
 * already shows the icon and title, so here only the description is shown.
 * The heading stays in the DOM so the section's aria-labelledby still names it.
 */
export function SectionHeader({
  id,
  icon,
  tone = "success",
  title,
  description,
  aside,
}: {
  id: string;
  icon: ReactNode;
  tone?: MedallionTone;
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="hidden lg:block">
        <Medallion tone={tone} size="lg">
          {icon}
        </Medallion>
      </span>
      <div className="min-w-0 flex-1">
        <div className="hidden flex-wrap items-center justify-between gap-2 lg:flex">
          <h2 id={id} className="text-[17px] font-bold tracking-[-0.015em] text-[var(--color-text)]">
            {title}
          </h2>
          {aside}
        </div>
        {description && <p className="text-sm leading-5 text-[var(--color-text-muted)] lg:mt-0.5">{description}</p>}
      </div>
    </div>
  );
}
