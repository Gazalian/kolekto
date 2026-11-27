# Kolekto brand

The design system is the **Kolekto Brand Book** (claude.ai design canvas, pages "Kolekto Brand Book", "Kolekto Logo System" and "Kolekto Brand Assets"). This folder is how it lives in code.

| File | What it is |
| --- | --- |
| `brand-palette.md` | The approved palette, roles and measured contrast (2026-11-27). |
| `brand-guide.md` | Audit, tokens, components, status system, page inventory, briefs, phased plan. Its "Latest report" says what is done and what is next. |
| `kit/` | Python that draws every brand file from one geometry source: logo, icons, pattern, social card, email header, illustrations, and the generated `Logo.tsx` / `Illustration.tsx`. |

## Where things are

| Thing | Location |
| --- | --- |
| Tokens (colour, shape, depth, motion, illustration and logo colours) | `packages/ui/src/tokens.css` |
| Fonts (Manrope, JetBrains Mono, OFL) | `apps/web/app/fonts/`, loaded in `apps/web/app/layout.tsx` with `next/font/local` |
| Logo in the UI | `<KolektoMark>`, `<KolektoWordmark>`, `<KolektoLogo>` from `@kolekto/ui` |
| Logo files (SVG) | `apps/web/public/brand/logo/` |
| Favicon, app icon, Apple icon, social card | `apps/web/app/` (Next.js file conventions) and `apps/web/app/manifest.ts` |
| Gather pattern | `apps/web/public/brand/pattern/`; CSS classes `k-pattern-brand`, `k-pattern-emerald`, `k-pattern-cream` in `globals.css` |
| Illustrations | `<Illustration name="…">` from `@kolekto/ui` (follows dark mode through `--illo-*`) |
| Status labels, tones and icons | `apps/web/lib/status-display.ts` and `<StatusBadge>` |
| PDF palette and vector logo | `apps/web/lib/pdf/brand.ts` |
| Email header and palette | `apps/worker/src/notification-email-templates.ts` (`brandHeader`), PNG at `/brand/email/kolekto-email-header.png` |

## Rules that are easy to break

- **Gold is a fill, never text.** Gold text uses `--color-accent-text`. Gold is the "goal reached" moment, not a status.
- **Never status by colour alone.** Emerald and the warning orange share a luminance. Use `<StatusBadge>`; a plain `<Badge>` adds the tone icon by itself.
- **Warnings are burnt orange**, never gold.
- **Cream is the page, white is the card.**
- **No gradients.** Use the Gather pattern; never put it behind body text.
- **Evergreen for small brand-coloured text** (9.9:1); emerald has the thinner margin (5.5:1).
- **Do not retype the wordmark.** Use the component or the SVG.
- A link that looks like a button is `<Link className={buttonClasses()}>`, never a `<Button>` inside a `<Link>`.

## Regenerating the brand files

```sh
# once: fonts for outlining the wordmark (Fontsource, OFL)
mkdir -p docs/brand/kit/fonts && cd docs/brand/kit/fonts
npm pack @fontsource/manrope@5 @fontsource/inter@5
for f in *.tgz; do mkdir -p "${f%.tgz}" && tar -xzf "$f" -C "${f%.tgz}"; done
cd ..

pip install fonttools pillow        # rsvg-convert must be on PATH (librsvg)
python3 build_logo.py               # logo, icons, pattern, social card, email header → out/
python3 build_illos.py              # illustrations → out/illustrations, out/Illustration.tsx
python3 build_logo_tsx.py           # out/Logo.tsx
```

Then copy what changed into place: `out/Logo.tsx` and `out/Illustration.tsx` → `packages/ui/src/components/`; `out/logo`, `out/pattern`, `out/email`, the 192/512/maskable icons → `apps/web/public/brand/`; `favicon.ico`, `icon.svg`, `apple-icon.png`, `opengraph-image.png`, `twitter-image.png` → `apps/web/app/`.

### Web fonts

`apps/web/app/fonts/*.woff2` are subsets of the full variable fonts from google/fonts (`ofl/manrope/Manrope[wght].ttf`, `ofl/jetbrainsmono/JetBrainsMono[wght].ttf`):

```sh
U="U+0000-00FF,U+0100-024F,U+0259,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-036F,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2190-2199,U+2212,U+2215,U+FEFF,U+FFFD"
pyftsubset 'Manrope[wght].ttf' --unicodes="$U" --layout-features='*' --flavor=woff2 --output-file=Manrope-Variable.woff2
pyftsubset 'JetBrainsMono[wght].ttf' --unicodes="$U" --layout-features='kern,liga,calt,tnum,zero' --flavor=woff2 --output-file=JetBrainsMono-Variable.woff2
```

Manrope does not draw ₦, ṣ or combining tone marks; the font stack falls back to the system font for those characters. PDFs keep DejaVu Sans, which draws them all.
