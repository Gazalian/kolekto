"""Kolekto logo + app icon + social + email assets, built from the Brand Book
mark (chevron K, trailing bar, gold contribution) and the outlined wordmark."""
import os, subprocess
from PIL import Image
from kit import mark_group, wordmark_title, svg_doc, Outliner, PALETTE as P, FONTS

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
for d in ["logo", "app", "social", "email", "png", "pattern"]:
    os.makedirs(f"{OUT}/{d}", exist_ok=True)


def write(path, content):
    with open(f"{OUT}/{path}", "w") as f:
        f.write(content)


def png(svg, out, w, h=None):
    args = ["rsvg-convert", "-w", str(w)] + (["-h", str(h)] if h else []) + ["-o", f"{OUT}/{out}", f"{OUT}/{svg}"]
    subprocess.run(args, check=True)


EM, EG, GOLD, WHITE = P["emerald"], P["evergreen"], P["gold"], P["white"]

# Mark colour sets: (tile, fg, accent)
MARKS = {
    "tile": (EM, WHITE, GOLD),                 # primary: app icon, avatars, lockup
    "color": ("none", EM, GOLD),               # untiled on cream / white
    "white": ("none", WHITE, GOLD),            # untiled on deep emerald / evergreen
    "dark": ("none", "#34D399", "#F0B65A"),    # untiled on night forest
    "mono-evergreen": ("none", EG, EG),
    "mono-emerald": ("none", EM, EM),
    "mono-black": ("none", "#000000", "#000000"),
    "mono-white": ("none", WHITE, WHITE),
    "tile-mono-black": ("#000000", WHITE, WHITE),
}
for name, (t, fg, ac) in MARKS.items():
    write(f"logo/kolekto-mark-{name}.svg", svg_doc(120, 120, mark_group(0, 0, 120, t, fg, ac)))
    write(f"logo/kolekto-mark-compact-{name}.svg", svg_doc(120, 120, mark_group(0, 0, 120, t, fg, ac, compact=True)))

# Wordmark --------------------------------------------------------------------
WORD = {"evergreen": EG, "white": WHITE, "cream": "#F3EFE7", "black": "#000000", "emerald": EM}
d, ww, cap = wordmark_title(0, 0, 100)
pad = 2
from kit import manrope
m = manrope()
desc = -min(0, m.bounds("k")[1]) * 100 / m.upm
for name, col in WORD.items():
    write(f"logo/kolekto-wordmark-{name}.svg",
          svg_doc(round(ww + 2 * pad, 1), round(cap + 2 * pad + desc, 1),
                  f'<path transform="translate({pad} {cap + pad:.2f})" d="{d}" fill="{col}"/>'))


# Lockups (proportions from the Brand Book: gap = 1/4 tile, wordmark 0.73 tile)
def lockup_h(mark, word_col, T=120, font_ratio=0.732, gap_ratio=0.25):
    t, fg, ac = MARKS[mark]
    size = font_ratio * T
    d2, w2, cap2 = wordmark_title(0, 0, size)
    gx = T * (1 + gap_ratio)
    base = T / 2 + cap2 / 2
    body = mark_group(0, 0, T, t, fg, ac) + f'<path transform="translate({gx:.2f} {base:.2f})" d="{d2}" fill="{word_col}"/>'
    return svg_doc(round(gx + w2 + 2, 1), T, body)


def lockup_v(mark, word_col, T=120):
    t, fg, ac = MARKS[mark]
    size = 0.46 * T
    d2, w2, cap2 = wordmark_title(0, 0, size)
    W = max(T, w2) + 4
    gap = 0.17 * T
    body = mark_group((W - T) / 2, 0, T, t, fg, ac)
    body += f'<path transform="translate({(W - w2) / 2:.2f} {T + gap + cap2:.2f})" d="{d2}" fill="{word_col}"/>'
    return svg_doc(round(W, 1), round(T + gap + cap2 + 6, 1), body)


LOCKUPS = {
    "primary": ("tile", EG),            # on cream / white
    "reversed": ("white", WHITE),       # on deep emerald / evergreen (tile removed)
    "dark": ("tile", "#F3EFE7"),        # on night forest
    "mono-evergreen": ("mono-evergreen", EG),
    "mono-black": ("mono-black", "#000000"),
    "mono-white": ("mono-white", WHITE),
}
for name, (mk, col) in LOCKUPS.items():
    fr = 0.78 if MARKS[mk][0] == "none" else 0.732
    write(f"logo/kolekto-lockup-{name}.svg", lockup_h(mk, col, font_ratio=fr))
    write(f"logo/kolekto-lockup-stacked-{name}.svg", lockup_v(mk, col))

# App icons -------------------------------------------------------------------
write("app/icon.svg", svg_doc(120, 120, mark_group(0, 0, 120, EM, WHITE, GOLD, compact=True)))
# Full-bleed square for iOS (the OS rounds the corners itself)
write("app/icon-bleed.svg", svg_doc(120, 120, mark_group(0, 0, 120, EM, WHITE, GOLD, radius=0)))
# Maskable (Android): mark inside the 80% safe zone
write("app/icon-maskable.svg", svg_doc(120, 120, f'<rect width="120" height="120" fill="{EM}"/>' +
      mark_group(15, 15, 90, "none", WHITE, GOLD)))
png("app/icon-bleed.svg", "app/apple-icon.png", 180)
png("app/icon-bleed.svg", "app/icon-192.png", 192)
png("app/icon-bleed.svg", "app/icon-512.png", 512)
png("app/icon-maskable.svg", "app/icon-maskable-512.png", 512)
for s in (16, 32, 48):
    png("app/icon.svg", f"png/favicon-{s}.png", s)
ims = [Image.open(f"{OUT}/png/favicon-{s}.png").convert("RGBA") for s in (16, 32, 48)]
ims[1].save(f"{OUT}/app/favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)], append_images=[ims[0], ims[2]])

for f, w in [("kolekto-mark-tile", 1024), ("kolekto-mark-tile", 512), ("kolekto-mark-color", 512),
             ("kolekto-mark-white", 512), ("kolekto-mark-compact-tile", 64)]:
    png(f"logo/{f}.svg", f"png/{f}-{w}.png", w)
for f in ["primary", "reversed", "dark", "mono-black"]:
    subprocess.run(["rsvg-convert", "-h", "240", "-o", f"{OUT}/png/kolekto-lockup-{f}.png",
                    f"{OUT}/logo/kolekto-lockup-{f}.svg"], check=True)


# Gather pattern (Brand Book graphic language) ---------------------------------
def gather(bg, fg, accent, cell=120, mark=72, n=4, gold_cells=((1, 2), (3, 0))):
    """Tileable 480 px tile: a 4x4 grid of marks at low contrast, gold on only
    two of sixteen (Brand Book: gold used sparingly; never behind body text)."""
    size = cell * n
    body = f'<rect width="{size}" height="{size}" fill="{bg}"/>'
    off = (cell - mark) / 2
    for r in range(n):
        for col in range(n):
            ac = accent if (r, col) in gold_cells else fg
            body += mark_group(col * cell + off, r * cell + off, mark, "none", fg, ac)
    return svg_doc(size, size, body, title="Kolekto gather pattern")


write("pattern/gather-emerald.svg", gather(EM, "rgba(255,255,255,0.09)", GOLD))
write("pattern/gather-evergreen.svg", gather(EG, "rgba(52,211,153,0.10)", GOLD))
write("pattern/gather-cream.svg", gather(P["cream"], P["mist"], GOLD))
# Light feature panels (--color-ink in light mode): mint ground, softened gold.
write("pattern/gather-mint.svg", gather("#F0F7F3", "#DDEEE5", "#EFC877"))
write("pattern/gather-night.svg", gather(P["night"], "rgba(52,211,153,0.07)", "#F0B65A"))
# Dark-mode feature panels: same marks on the dark --color-ink ground.
write("pattern/gather-ink-night.svg", gather("#0F2E22", "rgba(52,211,153,0.07)", "#F0B65A"))

# Email header (2x retina; shown at 240px) --------------------------------------
W, H, T = 480, 112, 64
size = 0.732 * T
d2, w2, cap2 = wordmark_title(0, 0, size)
x0 = (W - (T * 1.25 + w2)) / 2
y0 = (H - T) / 2
body = mark_group(x0, y0, T, EM, WHITE, GOLD) + \
    f'<path transform="translate({x0 + T * 1.25:.2f} {y0 + T / 2 + cap2 / 2:.2f})" d="{d2}" fill="{EG}"/>'
write("email/kolekto-email-header.svg", svg_doc(W, H, body, bg=WHITE))
png("email/kolekto-email-header.svg", "email/kolekto-email-header.png", 480, 112)

# Open Graph / WhatsApp default card 1200x630 -----------------------------------
m500 = Outliner(f"{FONTS}/fontsource-manrope-5.3.0/package/files/manrope-latin-500-normal.woff")
W, H = 1200, 630
T = 96
body = f'<rect width="{W}" height="{H}" fill="{P["cream"]}"/>'
# right panel: gather pattern
px = 760
body += f'<rect x="{px}" y="0" width="{W - px}" height="{H}" fill="{EM}"/>'
k = 0
for r in range(5):
    for cidx in range(4):
        gold = (r, cidx) in [(1, 2), (3, 0)]
        body += mark_group(px + 20 + cidx * 110, 20 + r * 120, 80, "none",
                           "rgba(255,255,255,0.12)", GOLD if gold else "rgba(255,255,255,0.12)")
# lockup
dl, wl, capl = wordmark_title(0, 0, 0.732 * T)
body += mark_group(80, 80, T, EM, WHITE, GOLD)
body += f'<path transform="translate({80 + T * 1.25:.2f} {80 + T / 2 + capl / 2:.2f})" d="{dl}" fill="{EG}"/>'
# headline
h1a, _ = manrope().text("Together,", 80, 340, 92, tracking=-0.05)
h1b, _ = manrope().text("it adds up.", 80, 440, 92, tracking=-0.05)
body += f'<path d="{h1a} {h1b}" fill="{EG}"/>'
sub1, _ = m500.text("Collect money as a group.", 80, 515, 32, tracking=-0.01)
sub2, _ = m500.text("Everyone sees the record.", 80, 560, 32, tracking=-0.01)
sub = sub1 + " " + sub2
body += f'<path d="{sub}" fill="{P["ink"]}"/>'
write("social/opengraph-image.svg", svg_doc(W, H, body, title="Kolekto. Together, it adds up."))
png("social/opengraph-image.svg", "social/opengraph-image.png", 1200, 630)
png("social/opengraph-image.svg", "social/twitter-image.png", 1200, 630)
print("built")
