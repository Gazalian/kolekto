import type { ReactNode } from "react";
import { cn } from "../cn.ts";
import { Money, type MoneySize } from "./Signature.tsx";

/*
 * Kolekto art: small flat drawings that give each kind of money and each kind
 * of collection its own face. Colours come from tokens (--bal-*, --cat-*), so
 * every drawing follows the light / dark theme. All art is decorative
 * (aria-hidden); the words beside it carry the meaning, and gold is only ever
 * a fill (Brand Book).
 */

// ── Balance kinds ───────────────────────────────────────────────────────────

export type BalanceKind = "available" | "settling" | "transit" | "withdrawn";

/** Literal class strings so Tailwind can see them. */
const BAL: Record<BalanceKind, { tile: string; muted: string; soft: string }> = {
  available: {
    tile: "bg-[var(--bal-available-bg)] text-[var(--bal-available-fg)]",
    muted: "text-[var(--bal-available-muted)]",
    soft: "bg-[var(--bal-available-soft)]",
  },
  settling: {
    tile: "bg-[var(--bal-settling-bg)] text-[var(--bal-settling-fg)]",
    muted: "text-[var(--bal-settling-muted)]",
    soft: "bg-[var(--bal-settling-soft)]",
  },
  transit: {
    tile: "bg-[var(--bal-transit-bg)] text-[var(--bal-transit-fg)]",
    muted: "text-[var(--bal-transit-muted)]",
    soft: "bg-[var(--bal-transit-soft)]",
  },
  withdrawn: {
    tile: "bg-[var(--bal-withdrawn-bg)] text-[var(--bal-withdrawn-fg)]",
    muted: "text-[var(--bal-withdrawn-muted)]",
    soft: "bg-[var(--bal-withdrawn-soft)]",
  },
};

/** Class strings for a surface in a balance tone (for cards that are not a BalanceTile). */
export function balanceTone(kind: BalanceKind) {
  return BAL[kind];
}

const PAPER = "var(--cat-paper)";
const GOLD = "var(--cat-gold)";

function Coin({ cx, cy, r, ring = "var(--cat-paper)" }: { cx: number; cy: number; r: number; ring?: string }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={GOLD} />
      <circle cx={cx} cy={cy} r={r * 0.62} fill="none" stroke={ring} strokeOpacity={0.55} strokeWidth={r * 0.16} />
    </g>
  );
}

/**
 * One drawing per balance kind:
 * available = an open wallet with a coin ready; settling = an hourglass with
 * gold sand; transit = a coin on its way to the bank; withdrawn = the bank,
 * with a tick.
 */
export function BalanceArt({ kind, className }: { kind: BalanceKind; className?: string }) {
  const art = `var(--bal-${kind}-art)`;
  const soft = `var(--bal-${kind}-soft)`;
  return (
    <svg viewBox="0 0 96 96" aria-hidden="true" focusable="false" className={cn("shrink-0", className)}>
      <circle cx="52" cy="48" r="40" fill={soft} />
      {kind === "available" && (
        <g>
          {/* a note peeking out of the wallet */}
          <rect x="24" y="22" width="44" height="26" rx="5" fill={PAPER} transform="rotate(-8 46 35)" />
          <rect x="31" y="29" width="18" height="4" rx="2" fill={soft} transform="rotate(-8 46 35)" />
          <rect x="14" y="36" width="62" height="42" rx="11" fill={art} />
          <rect x="14" y="36" width="62" height="10" rx="5" fill={PAPER} fillOpacity="0.22" />
          <rect x="54" y="49" width="26" height="17" rx="8.5" fill={PAPER} />
          <circle cx="63" cy="57.5" r="3.5" fill={art} />
          <Coin cx={76} cy={24} r={12} />
          <path d="M70.5 24.5l3.6 3.6 7-7.4" fill="none" stroke={PAPER} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
      {kind === "settling" && (
        <g>
          <rect x="22" y="14" width="44" height="8" rx="4" fill={art} />
          <rect x="22" y="74" width="44" height="8" rx="4" fill={art} />
          <path d="M28 22h32c0 15-11 19-11 26s11 11 11 26H28c0-15 11-19 11-26s-11-11-11-26z" fill={PAPER} stroke={art} strokeWidth="3" strokeLinejoin="round" />
          <path d="M33 27h22c-1 7-7 11-11 15-4-4-10-8-11-15z" fill={GOLD} />
          <path d="M44 50v12" stroke={GOLD} strokeWidth="2.5" strokeLinecap="round" strokeDasharray="2 3" />
          <path d="M32 72c2-6 7-9 12-9s10 3 12 9z" fill={GOLD} />
          {/* coins waiting beside it */}
          <ellipse cx="78" cy="76" rx="11" ry="4.5" fill={art} />
          <rect x="67" y="66" width="22" height="10" fill={GOLD} />
          <ellipse cx="78" cy="66" rx="11" ry="4.5" fill={GOLD} />
          <ellipse cx="78" cy="66" rx="6" ry="2.2" fill={PAPER} fillOpacity="0.5" />
        </g>
      )}
      {kind === "transit" && (
        <g>
          <path d="M26 40C30 18 60 14 70 40" fill="none" stroke={art} strokeWidth="3" strokeLinecap="round" strokeDasharray="5 6" />
          <path d="M63 36l7 5 3-8" fill="none" stroke={art} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          <Coin cx={24} cy={48} r={13} />
          {/* the bank */}
          <path d="M50 54l20-11 20 11z" fill={art} />
          <rect x="53" y="56" width="5" height="18" rx="1.5" fill={art} />
          <rect x="62.5" y="56" width="5" height="18" rx="1.5" fill={art} />
          <rect x="72" y="56" width="5" height="18" rx="1.5" fill={art} />
          <rect x="81.5" y="56" width="5" height="18" rx="1.5" fill={art} />
          <rect x="48" y="76" width="44" height="6" rx="3" fill={art} />
          <circle cx="70" cy="49.5" r="2.4" fill={GOLD} />
        </g>
      )}
      {kind === "withdrawn" && (
        <g>
          <path d="M14 40l34-20 34 20z" fill={art} />
          <rect x="18" y="42" width="60" height="5" rx="2.5" fill={art} />
          <rect x="22" y="50" width="8" height="22" rx="2" fill={art} />
          <rect x="36" y="50" width="8" height="22" rx="2" fill={art} />
          <rect x="50" y="50" width="8" height="22" rx="2" fill={art} />
          <rect x="64" y="50" width="8" height="22" rx="2" fill={art} fillOpacity="0.55" />
          <rect x="14" y="75" width="68" height="7" rx="3.5" fill={art} />
          <circle cx="48" cy="33" r="4" fill={GOLD} />
          <circle cx="76" cy="70" r="14" fill={PAPER} />
          <circle cx="76" cy="70" r="11" fill={GOLD} />
          <path d="M70.5 70.5l3.8 3.8 7.4-7.8" fill="none" stroke={PAPER} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}

/**
 * A money figure on its own coloured ground: available is mint, settling is
 * honey, pending withdrawals are sky, withdrawn is lavender. The label always
 * names the kind, so colour is never the only signal. `value` is rendered
 * through Money unchanged.
 */
export function BalanceTile({
  kind,
  label,
  value,
  note,
  size = "lg",
  rounded = "lg",
  className,
  children,
}: {
  kind: BalanceKind;
  label: ReactNode;
  value: string;
  note?: ReactNode;
  size?: MoneySize;
  /** Corner radius: "lg" inside a panel, "xl" when the tile is a card of its own. */
  rounded?: "lg" | "xl";
  className?: string;
  /** An action under the figure (e.g. the withdraw button). */
  children?: ReactNode;
}) {
  const t = BAL[kind];
  const big = size === "xl" || size === "hero";
  return (
    <div
      className={cn(
        "relative isolate flex flex-col overflow-hidden",
        rounded === "xl" ? "rounded-[var(--radius-xl)]" : "rounded-[var(--radius-lg)]",
        big ? "p-5 sm:p-6" : "p-4 sm:p-5",
        t.tile,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("absolute -bottom-16 -right-12 -z-10 h-36 w-36 rounded-full opacity-60", t.soft)} />
      {/* The header is as tall as the drawing, so figures line up across a row of tiles. */}
      <div className={cn("flex items-start justify-between gap-3", big ? "min-h-16 sm:min-h-[72px]" : "min-h-12 sm:min-h-14")}>
        <p className={cn("pt-1 font-mono text-[11px] font-semibold uppercase leading-4 tracking-[0.1em]", t.muted)}>{label}</p>
        <BalanceArt kind={kind} className={big ? "-mr-1 -mt-1 h-16 w-16 sm:h-[72px] sm:w-[72px]" : "-mr-1 -mt-1 h-12 w-12 sm:h-14 sm:w-14"} />
      </div>
      <div className="pt-1">
        <Money value={value} size={size} weight="extrabold" />
        {note && <p className={cn("mt-1 text-xs leading-4", t.muted)}>{note}</p>}
      </div>
      {children && <div className="mt-auto">{children}</div>}
    </div>
  );
}

// ── Collection covers ───────────────────────────────────────────────────────

export type CoverCategory = "dues" | "contribution" | "event" | "fundraiser" | "items" | "other";

const COVER_KEYS: readonly CoverCategory[] = ["dues", "contribution", "event", "fundraiser", "items", "other"];

export function coverCategory(category: string): CoverCategory {
  return (COVER_KEYS as readonly string[]).includes(category) ? (category as CoverCategory) : "other";
}

/** Faint confetti shared by every cover, so they read as one family. */
function Sprinkles({ c }: { c: string }) {
  return (
    <g fill={c}>
      <circle cx="26" cy="22" r="3" />
      <circle cx="64" cy="104" r="2.5" />
      <circle cx="118" cy="30" r="2" />
      <rect x="96" y="82" width="8" height="8" rx="2" transform="rotate(20 100 86)" />
      <rect x="40" y="58" width="6" height="6" rx="1.5" transform="rotate(-15 43 61)" />
      <circle cx="150" cy="112" r="3" />
    </g>
  );
}

/**
 * The cover drawing for a collection without an uploaded flyer: one scene per
 * purpose. dues = a calendar with paid days; contribution = a jar filling with
 * coins; event = a ticket and confetti; fundraiser = a heart over rising bars;
 * items = a shopping bag with a tag; other = the Kolekto mark.
 * Scenes sit to the right (and the crop keeps the right edge), leaving room
 * for chips on the left.
 */
export function CollectionCover({ category, className }: { category: string; className?: string }) {
  const k = coverCategory(category);
  const bg = `var(--cat-${k}-bg)`;
  const art = `var(--cat-${k}-art)`;
  const soft = `var(--cat-${k}-soft)`;
  return (
    <svg
      viewBox="0 0 320 128"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
      focusable="false"
      className={cn("block h-full w-full", className)}
    >
      <rect width="320" height="128" fill={bg} />
      <circle cx="252" cy="70" r="74" fill={soft} />
      <circle cx="160" cy="150" r="46" fill={soft} fillOpacity="0.6" />
      <Sprinkles c={soft} />
      {k === "dues" && (
        <g>
          <g transform="rotate(-4 246 64)">
            <rect x="204" y="22" width="86" height="84" rx="12" fill={PAPER} />
            <path d="M204 34a12 12 0 0112-12h62a12 12 0 0112 12v8h-86z" fill={art} />
            <rect x="222" y="14" width="6" height="16" rx="3" fill={art} />
            <rect x="266" y="14" width="6" height="16" rx="3" fill={art} />
            {[0, 1, 2].map((r) =>
              [0, 1, 2, 3].map((c) => (
                <rect
                  key={`${r}-${c}`}
                  x={214 + c * 18}
                  y={50 + r * 17}
                  width="12"
                  height="11"
                  rx="3"
                  fill={r * 4 + c < 6 ? art : soft}
                  fillOpacity={r * 4 + c < 6 ? 0.9 : 1}
                />
              )),
            )}
            <circle cx={214 + 2 * 18 + 6} cy={50 + 17 + 5.5} r="9" fill={GOLD} />
          </g>
          {/* a small stack of coins */}
          <ellipse cx="180" cy="104" rx="16" ry="5.5" fill={art} />
          <rect x="164" y="88" width="32" height="16" fill={GOLD} />
          <ellipse cx="180" cy="88" rx="16" ry="5.5" fill={GOLD} />
          <ellipse cx="180" cy="88" rx="9" ry="2.6" fill={PAPER} fillOpacity="0.5" />
          <ellipse cx="180" cy="96" rx="16" ry="1" fill={art} fillOpacity="0.25" />
        </g>
      )}
      {k === "contribution" && (
        <g>
          <rect x="222" y="22" width="52" height="12" rx="5" fill={art} />
          <path d="M216 40c0-4 3-6 7-6h50c4 0 7 2 7 6v52c0 10-8 18-18 18h-28c-10 0-18-8-18-18z" fill={PAPER} fillOpacity="0.85" stroke={art} strokeWidth="3.5" />
          <path d="M219.5 74h57v18c0 8-6 14.5-14.5 14.5h-28c-8 0-14.5-6.5-14.5-14.5z" fill={soft} />
          <Coin cx={234} cy={90} r={9} ring={art} />
          <Coin cx={256} cy={94} r={9} ring={art} />
          <Coin cx={246} cy={78} r={9} ring={art} />
          {/* coins dropping in */}
          <Coin cx={248} cy={8} r={8} ring={art} />
          <Coin cx={292} cy={36} r={10} ring={art} />
          <Coin cx={196} cy={56} r={7} ring={art} />
          <path d="M248 20v6M300 50l4 4M190 68l-4 4" stroke={art} strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {k === "event" && (
        <g>
          <g transform="rotate(-10 248 66)">
            <path
              d="M196 38a8 8 0 018-8h88a8 8 0 018 8v12a10 10 0 000 20v12a8 8 0 01-8 8h-88a8 8 0 01-8-8V70a10 10 0 000-20z"
              fill={art}
            />
            <path d="M268 34v52" stroke={PAPER} strokeWidth="2.5" strokeDasharray="4 5" strokeOpacity="0.7" />
            <rect x="210" y="46" width="44" height="7" rx="3.5" fill={PAPER} />
            <rect x="210" y="59" width="30" height="5" rx="2.5" fill={PAPER} fillOpacity="0.6" />
            <rect x="210" y="70" width="36" height="5" rx="2.5" fill={PAPER} fillOpacity="0.6" />
            <circle cx="284" cy="60" r="8" fill={GOLD} />
          </g>
          {/* confetti */}
          <rect x="190" y="12" width="9" height="5" rx="2" fill={GOLD} transform="rotate(30 194 14)" />
          <rect x="300" y="18" width="10" height="5" rx="2" fill={art} transform="rotate(-25 305 20)" />
          <rect x="296" y="100" width="9" height="5" rx="2" fill={GOLD} transform="rotate(50 300 102)" />
          <circle cx="184" cy="98" r="4" fill={art} />
          <circle cx="232" cy="112" r="3" fill={GOLD} />
          <path d="M176 40q6-6 12 0t12 0" fill="none" stroke={art} strokeWidth="3" strokeLinecap="round" />
        </g>
      )}
      {k === "fundraiser" && (
        <g>
          {/* rising bars toward a target */}
          <rect x="180" y="86" width="14" height="24" rx="4" fill={soft} stroke={art} strokeWidth="2" />
          <rect x="200" y="72" width="14" height="38" rx="4" fill={art} fillOpacity="0.45" />
          <rect x="220" y="56" width="14" height="54" rx="4" fill={art} fillOpacity="0.7" />
          <rect x="240" y="40" width="14" height="70" rx="4" fill={art} />
          <path d="M176 112h108" stroke={art} strokeWidth="3" strokeLinecap="round" />
          <path d="M178 30h96" stroke={art} strokeWidth="2" strokeDasharray="4 5" strokeOpacity="0.6" />
          {/* the heart */}
          <path
            d="M282 76c-2-1-26-15-26-33 0-9 7-15 15-15 5 0 9 3 11 6 2-3 6-6 11-6 8 0 15 6 15 15 0 18-24 32-26 33z"
            fill={art}
          />
          <path d="M268 40c2-4 6-5 9-4" fill="none" stroke={PAPER} strokeWidth="3" strokeLinecap="round" strokeOpacity="0.7" />
          <circle cx="306" cy="20" r="6" fill={GOLD} />
          <circle cx="264" cy="98" r="5" fill={GOLD} />
        </g>
      )}
      {k === "items" && (
        <g>
          <path d="M230 46v-8a18 18 0 0136 0v8" fill="none" stroke={art} strokeWidth="5" strokeLinecap="round" />
          <path d="M210 46h76l-6 60a8 8 0 01-8 7h-48a8 8 0 01-8-7z" fill={art} />
          <path d="M210 46h76l-1 10h-74z" fill={PAPER} fillOpacity="0.2" />
          <circle cx="232" cy="58" r="3.5" fill={PAPER} />
          <circle cx="264" cy="58" r="3.5" fill={PAPER} />
          {/* the price tag */}
          <g transform="rotate(18 290 86)">
            <path d="M276 70h24a6 6 0 016 6v20a6 6 0 01-6 6h-24l-10-16z" fill={GOLD} />
            <circle cx="276" cy="86" r="3.5" fill={bg} />
            <rect x="284" y="80" width="14" height="4" rx="2" fill={PAPER} fillOpacity="0.8" />
            <rect x="284" y="88" width="9" height="4" rx="2" fill={PAPER} fillOpacity="0.6" />
          </g>
          {/* a small box */}
          <rect x="166" y="84" width="34" height="28" rx="5" fill={PAPER} stroke={art} strokeWidth="2.5" />
          <path d="M183 84v28" stroke={art} strokeWidth="2.5" />
          <path d="M166 94h34" stroke={art} strokeWidth="2.5" strokeOpacity="0.5" />
        </g>
      )}
      {k === "other" && (
        <g>
          <rect x="212" y="26" width="76" height="76" rx="20" fill={art} transform="rotate(-6 250 64)" />
          <g transform="rotate(-6 250 64)">
            <rect x="232" y="44" width="9" height="40" rx="4.5" fill={PAPER} />
            <path d="M268 44l-20 20 20 20" fill="none" stroke={PAPER} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="274" cy="84" r="6" fill={GOLD} />
          </g>
          <Coin cx={190} cy={96} r={11} ring={art} />
          <Coin cx={302} cy={24} r={8} ring={art} />
        </g>
      )}
    </svg>
  );
}

// ── Community band ──────────────────────────────────────────────────────────

const BAND_KEYS: readonly CoverCategory[] = ["dues", "event", "contribution", "items", "fundraiser"];

function hashSeed(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return h;
}

/**
 * The coloured band at the top of a community card. The colour family is
 * picked from the community's name, so each community keeps the same band
 * every time it is seen; the drawing is the Kolekto mark among coins.
 */
export function CommunityBand({ seed, className }: { seed: string; className?: string }) {
  const h = hashSeed(seed);
  const k = BAND_KEYS[h % BAND_KEYS.length]!;
  const bg = `var(--cat-${k}-bg)`;
  const art = `var(--cat-${k}-art)`;
  const soft = `var(--cat-${k}-soft)`;
  // A little variety in where the mark sits.
  const x = 118 + (h % 4) * 18;
  const tilt = (h % 2 === 0 ? -1 : 1) * 8;
  return (
    <svg
      viewBox="0 0 320 96"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
      className={cn("block h-full w-full", className)}
    >
      <rect width="320" height="96" fill={bg} />
      <circle cx="300" cy="-6" r="66" fill={soft} />
      <circle cx="30" cy="104" r="44" fill={soft} fillOpacity="0.7" />
      <g fill={soft}>
        <circle cx="70" cy="22" r="4" />
        <circle cx="118" cy="70" r="3" />
        <rect x="96" y="30" width="8" height="8" rx="2" transform="rotate(20 100 34)" />
        <circle cx={x + 82} cy="80" r="3" />
      </g>
      <g transform={`rotate(${tilt} ${x + 22} 46)`}>
        <rect x={x} y="24" width="44" height="44" rx="13" fill={art} />
        <rect x={x + 11} y="34" width="6" height="24" rx="3" fill={PAPER} />
        <path d={`M${x + 33} 34l-11 12 11 12`} fill="none" stroke={PAPER} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={x + 35} cy="58" r="4" fill={GOLD} />
      </g>
      <Coin cx={x + 64} cy={30} r={9} ring={art} />
      <Coin cx={x - 18} cy={66} r={7} ring={art} />
    </svg>
  );
}

// ── Flow art: one drawing per way of collecting ─────────────────────────────

/** The seven ways to collect in the new-collection wizard (the keys in apps/web …/collections/new/flows.ts). */
export type FlowArtKind = "fixed" | "recurring" | "open" | "tiered" | "items" | "ticketing" | "fundraiser";

const FLOW_FAMILY: Record<FlowArtKind, CoverCategory> = {
  fixed: "dues",
  recurring: "dues",
  open: "contribution",
  tiered: "contribution",
  items: "items",
  ticketing: "event",
  fundraiser: "fundraiser",
};

export function isFlowArtKind(key: string): key is FlowArtKind {
  return key in FLOW_FAMILY;
}

/**
 * A square spot drawing for each way of collecting. The colour family is the
 * collection's category (the one CollectionCover uses on its card, so a type
 * keeps its colour from the picker to the list); the drawing is unique to
 * the type:
 *
 *   fixed       three equal coin stacks under an equals sign: everyone pays the same
 *   recurring   a calendar page with a repeat arrow
 *   open        a jar, coins of different sizes going in: give what you choose
 *   tiered      three fanned cards, the front one gold-starred: levels and packages
 *   items       a shopping bag with a price tag
 *   ticketing   a ticket with a perforated stub
 *   fundraiser  a heart with rising bars inside: support that grows
 *
 * Decorative: the words next to it say what it is.
 */
export function FlowArt({ kind, className }: { kind: FlowArtKind; className?: string }) {
  const k = FLOW_FAMILY[kind];
  const bg = `var(--cat-${k}-bg)`;
  const art = `var(--cat-${k}-art)`;
  const soft = `var(--cat-${k}-soft)`;
  return (
    // Clipped to the tile's own rounded square (rx 20 of 72 ≈ 27.8%), so the
    // corner circles never square off a corner.
    <svg
      viewBox="0 0 72 72"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0 [clip-path:inset(0_round_27.8%)]", className)}
    >
      <rect width="72" height="72" rx="20" fill={bg} />
      <circle cx="60" cy="10" r="20" fill={soft} fillOpacity="0.7" />
      <circle cx="8" cy="66" r="10" fill={soft} fillOpacity="0.55" />

      {kind === "fixed" && (
        <g>
          <rect x="24" y="10" width="24" height="14" rx="7" fill={PAPER} />
          <rect x="30" y="14.2" width="12" height="2.4" rx="1.2" fill={art} />
          <rect x="30" y="18.6" width="12" height="2.4" rx="1.2" fill={art} />
          {[19, 36, 53].map((cx) => (
            <g key={cx}>
              <rect x={cx - 7} y="35" width="14" height="17" fill={GOLD} />
              <ellipse cx={cx} cy="52" rx="7" ry="2.8" fill={GOLD} />
              <path d={`M${cx - 7} 41h14M${cx - 7} 46.5h14`} stroke={art} strokeOpacity="0.35" strokeWidth="1.2" />
              <ellipse cx={cx} cy="35" rx="7" ry="2.8" fill={GOLD} />
              <ellipse cx={cx} cy="35" rx="4" ry="1.4" fill={PAPER} fillOpacity="0.55" />
            </g>
          ))}
          <rect x="9" y="56" width="54" height="3" rx="1.5" fill={art} fillOpacity="0.4" />
        </g>
      )}

      {kind === "recurring" && (
        <g>
          <rect x="12" y="15" width="38" height="38" rx="8" fill={PAPER} />
          <path d="M12 23a8 8 0 018-8h22a8 8 0 018 8v3H12z" fill={art} />
          <rect x="20" y="10" width="4.5" height="10" rx="2.25" fill={art} />
          <rect x="37.5" y="10" width="4.5" height="10" rx="2.25" fill={art} />
          {[0, 1].map((r) =>
            [0, 1, 2].map((c) => (
              <rect key={`${r}-${c}`} x={18 + c * 9.5} y={31 + r * 9} width="6" height="5.5" rx="1.8" fill={r === 0 && c === 1 ? GOLD : soft} />
            )),
          )}
          <circle cx="50" cy="50" r="13" fill={art} />
          <path d="M43.5 50a6.5 6.5 0 101.9-4.6" fill="none" stroke={PAPER} strokeWidth="2.6" strokeLinecap="round" />
          <path d="M45.4 41.4v4h4" fill="none" stroke={PAPER} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}

      {kind === "open" && (
        <g>
          <rect x="23" y="20" width="26" height="7" rx="3.5" fill={art} />
          <path d="M19 31c0-2.2 1.8-4 4-4h26c2.2 0 4 1.8 4 4v17c0 6-4.5 10.5-10.5 10.5h-13C23.5 58.5 19 54 19 48z" fill={PAPER} stroke={art} strokeWidth="2.6" />
          <path d="M20.3 43h31.4v5c0 5.2-3.8 9.2-9.2 9.2h-13c-5.4 0-9.2-4-9.2-9.2z" fill={soft} />
          <Coin cx={29} cy={49} r={5.5} ring={art} />
          <Coin cx={42} cy={50} r={4} ring={art} />
          <Coin cx={36} cy={42} r={3.2} ring={art} />
          <Coin cx={58} cy={18} r={6} ring={art} />
          <Coin cx={13} cy={15} r={3.5} ring={art} />
          <path d="M58 28v4M13 22v3" stroke={art} strokeWidth="2.2" strokeLinecap="round" />
        </g>
      )}

      {kind === "tiered" && (
        <g>
          <rect x="11" y="22" width="28" height="36" rx="6" fill={soft} transform="rotate(-16 25 40)" />
          <rect x="21" y="18" width="28" height="38" rx="6" fill={art} fillOpacity="0.55" transform="rotate(-4 35 37)" />
          <g transform="rotate(9 46 36)">
            <rect x="31" y="15" width="30" height="42" rx="6" fill={PAPER} stroke={art} strokeWidth="2.4" />
            <path d="M46 21.5l2 4.1 4.5.6-3.3 3.1.8 4.4-4-2.1-4 2.1.8-4.4-3.3-3.1 4.5-.6z" fill={GOLD} />
            <rect x="37" y="39" width="18" height="3" rx="1.5" fill={art} />
            <rect x="37" y="45" width="13" height="3" rx="1.5" fill={art} fillOpacity="0.55" />
            <rect x="37" y="51" width="9" height="2.6" rx="1.3" fill={art} fillOpacity="0.35" />
          </g>
        </g>
      )}

      {kind === "items" && (
        <g>
          <path d="M28 25v-3.5a8 8 0 0116 0V25" fill="none" stroke={art} strokeWidth="3" strokeLinecap="round" />
          <path d="M17 29a4 4 0 014-4h30a4 4 0 014 4l-1.6 24a6 6 0 01-6 5.6H24.6a6 6 0 01-6-5.6z" fill={art} />
          <path d="M17.4 34h37.2" stroke={PAPER} strokeOpacity="0.3" strokeWidth="2" />
          <circle cx="28" cy="30" r="1.8" fill={PAPER} />
          <circle cx="44" cy="30" r="1.8" fill={PAPER} />
          <path d="M44 30c2 6 5 9 9 10" fill="none" stroke={PAPER} strokeWidth="1.4" strokeDasharray="2 2" />
          <g transform="rotate(18 56 45)">
            <path d="M47 39.5a3 3 0 013-3h11a3 3 0 013 3v11a3 3 0 01-3 3H50a3 3 0 01-3-3z" fill={GOLD} />
            <circle cx="51.5" cy="41" r="1.6" fill={art} />
            <rect x="51" y="46" width="9" height="2.4" rx="1.2" fill={PAPER} fillOpacity="0.85" />
          </g>
        </g>
      )}

      {kind === "ticketing" && (
        <g>
          <g transform="rotate(-12 36 38)">
            <path
              d="M10 28a4 4 0 014-4h44a4 4 0 014 4v5.5a5 5 0 000 10V49a4 4 0 01-4 4H14a4 4 0 01-4-4v-5.5a5 5 0 000-10z"
              fill={art}
            />
            <path d="M48 27v23" stroke={PAPER} strokeWidth="2" strokeDasharray="2.6 3" strokeOpacity="0.75" strokeLinecap="round" />
            <rect x="17" y="31" width="22" height="4.2" rx="2.1" fill={PAPER} />
            <rect x="17" y="39" width="15" height="3" rx="1.5" fill={PAPER} fillOpacity="0.6" />
            <rect x="17" y="45" width="18" height="3" rx="1.5" fill={PAPER} fillOpacity="0.6" />
            <circle cx="55" cy="38.5" r="3.6" fill={GOLD} />
          </g>
          <rect x="12" y="10" width="6" height="3.4" rx="1.4" fill={GOLD} transform="rotate(30 15 12)" />
          <rect x="54" y="58" width="6" height="3.4" rx="1.4" fill={art} transform="rotate(-25 57 60)" />
          <circle cx="15" cy="60" r="2.2" fill={GOLD} />
        </g>
      )}

      {kind === "fundraiser" && (
        <g>
          <path d="M36 59S16 47.5 16 32.5a10.5 10.5 0 0120-4.6 10.5 10.5 0 0120 4.6C56 47.5 36 59 36 59z" fill={art} />
          <rect x="26" y="38" width="5" height="9" rx="2.5" fill={PAPER} fillOpacity="0.75" />
          <rect x="33.5" y="33" width="5" height="14" rx="2.5" fill={PAPER} fillOpacity="0.9" />
          <rect x="41" y="28" width="5" height="19" rx="2.5" fill={PAPER} />
          <Coin cx={57} cy={16} r={6} ring={art} />
          <path d="M14 17l3-3 3 3M17 14v8" fill="none" stroke={art} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      )}
    </svg>
  );
}
