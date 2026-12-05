# Kolekto brand palette

Status: Approved (2026-11-27). Applied to `packages/ui/src/tokens.css` on branch `feat/brand-system`.

## Why this palette

Kolekto is how communities (associations, churches, alumni groups, cooperatives, ajo/esusu circles, estates, families) collect money and keep a record the community owns. Most contributors arrive from a WhatsApp link on a phone, often outdoors, often on a low-cost device.

The brand has to feel trustworthy (money is involved, so calm and solid), transparent (everyone can see the record), communal and warm (a community tool, not a bank) and lasting (the record outlives any one treasurer).

Deep emerald carries money, growth and value. Evergreen anchors it with depth and permanence. Harvest gold adds warmth and celebration (pooled contributions, aso-ebi, a goal reached). Cream replaces cold white.

The combination is distinct in the Nigerian fintech space (purple: Kuda, PalmPay; blue: Moniepoint, PiggyVest, Cowrywise; bright mint green: OPay; orange: Flutterwave). Bright emerald was rejected because it fails contrast with white text and reads too close to OPay.

## Core colours

| Name | Hex | Role |
| --- | --- | --- |
| Deep emerald | `#047857` | Primary: buttons, links, active states, brand marks |
| Evergreen | `#0F4C3A` | Primary dark: headers, pressed state, small or thin brand text |
| Harvest gold | `#E5A230` | Accent: progress fills, goal reached, highlights. Fill only, never text |
| Shea cream | `#FAF7F2` | Page background (light mode) |
| Deep ink | `#1A2420` | Body text |

## Supporting colours

| Name | Hex | Role |
| --- | --- | --- |
| Emerald mist | `#DCF2E8` | Green tint: selected rows, paid badge background |
| Honey | `#FBEFD5` | Gold tint: highlight backgrounds |
| Gold dark | `#9A6212` | The only gold allowed as text |
| Stone | `#5C6761` | Muted / secondary text |
| White | `#FFFFFF` | Cards on cream |

## Status colours

| State | Text / fill | Tint background | Notes |
| --- | --- | --- | --- |
| Paid / success | `#047857` | `#DCF2E8`, text `#0F4C3A` | Green always means money came in |
| Pending / warning | `#B54708` | `#FDEBD8`, text `#8A3606` | Burnt orange, never gold |
| Failed / danger | `#B42318` | `#FDE8E6` | |
| Being checked / info | `#1F5F8B` | `#E4EEF6` | Added by the brand guide (section 3) |

## Dark mode

| Name | Hex | Role |
| --- | --- | --- |
| Night forest | `#0B1A15` | Page background |
| Emerald light | `#34D399` | Primary on dark; button text on it is `#0B1A15` |
| Gold | `#F0B65A` | Accent on dark |
| Cream text | `#F3EFE7` | Body text |
| Stone light | `#9AA6A0` | Muted text |

## Contrast (WCAG 2.1, measured)

| Pair | Ratio | Result |
| --- | --- | --- |
| White on deep emerald | 5.48:1 | AA |
| Deep emerald on cream | 5.13:1 | AA |
| White on evergreen | 9.93:1 | AAA |
| Deep ink on cream | 14.92:1 | AAA |
| Stone on cream | 5.51:1 | AA |
| Deep ink on harvest gold | 7.24:1 | AAA |
| Gold dark on cream | 4.76:1 | AA |
| Evergreen on emerald mist | 8.47:1 | AAA |
| Deep emerald on emerald mist | 4.68:1 | AA (barely; prefer evergreen) |
| Warning text on its tint | 6.91:1 | AA |
| Danger on cream | 6.15:1 | AA |
| Danger on its tint | 5.59:1 | AA |
| Night forest on emerald light | 9.31:1 | AAA |
| Gold on night forest | 9.84:1 | AAA |
| Cream text on night forest | 15.61:1 | AAA |
| Stone light on night forest | 7.11:1 | AAA |
| Harvest gold on cream | 2.06:1 | Fails: never use gold as text |

## Usage rules

- Gold is a fill, never text. Use gold dark `#9A6212` if gold-coloured text is unavoidable.
- Deep emerald has a thinner margin than evergreen (5.5:1 vs 9.9:1). Use evergreen for small, thin or long-form brand-coloured text.
- Never signal status by colour alone. Deep emerald and the warning orange have the same luminance (1.01:1), so to colour-blind users paid and pending can look identical. Every status badge carries an icon and a word.
- Warnings are burnt orange, not gold, so pending is never confused with the brand accent.
- Cream is the default page background, white is for cards on top of it.
