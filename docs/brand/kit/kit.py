"""Kolekto brand kit: one geometry source for logo, pattern and illustrations.

Every colour is a named role. `fill(role)` returns either the hex value (for
standalone .svg / .png assets) or a CSS variable with the hex fallback (for
the React illustration components, so dark mode can recolour them).
"""
import math
import os
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

# Fontsource packages unpacked here: `npm pack @fontsource/manrope@5 @fontsource/inter@5`
# then untar each into a folder named after the tarball (see README).
FONTS = os.environ.get("KOLEKTO_FONT_DIR", os.path.join(os.path.dirname(__file__), "fonts"))
MANROPE_800 = f"{FONTS}/fontsource-manrope-5.3.0/package/files/manrope-latin-800-normal.woff"
INTER_700 = f"{FONTS}/fontsource-inter-5.3.0/package/files/inter-latin-700-normal.woff"
INTER_500 = f"{FONTS}/fontsource-inter-5.3.0/package/files/inter-latin-500-normal.woff"

PALETTE = {
    "emerald": "#047857",
    "evergreen": "#0F4C3A",
    "gold": "#E5A230",
    "golddark": "#9A6212",
    "cream": "#FAF7F2",
    "ink": "#1A2420",
    "mist": "#DCF2E8",
    "honey": "#FBEFD5",
    "stone": "#5C6761",
    "stonelight": "#C9CFC9",
    "white": "#FFFFFF",
    "skin1": "#6B3F24",   # deep
    "skin2": "#9A5F38",   # medium
    "skin3": "#C68B59",   # light brown
    "warmline": "#E7E1D6",
    "night": "#0B1A15",
}

MODE = {"vars": False}


def c(role):
    hexv = PALETTE[role]
    if MODE["vars"]:
        return f"var(--illo-{role}, {hexv})"
    return hexv


# ---------------------------------------------------------------- logo -----

def _seg(i, n, R, gap, cx=60, cy=60):
    step = 2 * math.pi / n
    mid = -math.pi / 2 + step / 2 + i * step
    half = (step - gap / R) / 2
    a1, a2 = mid - half, mid + half
    f = lambda v: f"{v:.3f}"
    return (f"M{f(cx + R * math.cos(a1))} {f(cy + R * math.sin(a1))}"
            f"A{R} {R} 0 0 1 {f(cx + R * math.cos(a2))} {f(cy + R * math.sin(a2))}")


def symbol_paths(ring="#047857", k="#0F4C3A", gold="#E5A230", compact=False):
    """The symbol on a 120x120 grid, centred at (60,60), no tile.
    Full: 6 ring segments (R44, stroke 12) + K (stroke 11). Gold = 1 o'clock.
    Compact (<=24px): 4 thicker segments, no K."""
    out = []
    if compact:
        n, R, sw, gap = 4, 40, 18, 26
    else:
        n, R, sw, gap = 6, 44, 12, 18
    for i in range(n):
        col = gold if i == 0 else ring
        out.append(f'<path d="{_seg(i, n, R, gap)}" fill="none" stroke="{col}" '
                   f'stroke-width="{sw}" stroke-linecap="round"/>')
    if not compact:
        out.append(f'<path d="M44 38V82M76 38L50 60L76 82" fill="none" stroke="{k}" '
                   f'stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>')
    return "\n".join(out)


def symbol_group(x, y, size, tile=None, ring="#047857", k="#0F4C3A", gold="#E5A230",
                 compact=False, radius=0.23, shape="squircle"):
    """Symbol placed at (x,y) with side `size`. With a tile, the mark fills 78%
    (86% compact); without, the ring's outer edge meets the box (scale 1.16)."""
    s = size / 120
    parts = [f'<g transform="translate({x:.2f} {y:.2f}) scale({s:.5f})">']
    if tile:
        rx = 60 if shape == "circle" else 120 * radius
        parts.append(f'<rect width="120" height="120" rx="{rx:.2f}" fill="{tile}"/>')
        sc = 0.86 if compact else 0.78
    else:
        sc = 1.2 if compact else 1.16
    parts.append(f'<g transform="translate(60 60) scale({sc}) translate(-60 -60)">')
    parts.append(symbol_paths(ring, k, gold, compact))
    parts.append("</g></g>")
    return "\n".join(parts)


# ------------------------------------------------------------- type -> path -

class Outliner:
    def __init__(self, path):
        self.font = TTFont(path)
        self.gs = self.font.getGlyphSet()
        self.cmap = self.font.getBestCmap()
        self.upm = self.font["head"].unitsPerEm
        self.hmtx = self.font["hmtx"]

    def glyph(self, ch):
        return self.cmap[ord(ch)]

    def advance(self, ch):
        return self.hmtx[self.glyph(ch)][0]

    def bounds(self, ch):
        bp = BoundsPen(self.gs)
        self.gs[self.glyph(ch)].draw(bp)
        return bp.bounds

    def text(self, s, x, y, size, tracking=0.0, replace=None):
        """Return (svg path d, width). y is the baseline. tracking in em.
        `replace` maps a char to a callable(ox, baseline, scale) -> d string."""
        sc = size / self.upm
        d = []
        pen_x = 0.0
        for ch in s:
            if ch == " ":
                pen_x += self.advance(" ") + tracking * self.upm
                continue
            if replace and ch in replace:
                d.append(replace[ch](x + pen_x * sc, y, sc))
            else:
                sp = SVGPathPen(self.gs)
                tp = TransformPen(sp, (sc, 0, 0, -sc, x + pen_x * sc, y))
                self.gs[self.glyph(ch)].draw(tp)
                d.append(sp.getCommands())
            pen_x += self.advance(ch) + tracking * self.upm
        width = (pen_x - tracking * self.upm) * sc
        return " ".join(d), width


_manrope = None
_inter7 = None
_inter5 = None


def manrope():
    global _manrope
    _manrope = _manrope or Outliner(MANROPE_800)
    return _manrope


def inter(weight=700):
    global _inter7, _inter5
    if weight == 700:
        _inter7 = _inter7 or Outliner(INTER_700)
        return _inter7
    _inter5 = _inter5 or Outliner(INTER_500)
    return _inter5


def ring_path(cx, cy, r_out, r_in):
    def circ(r, sweep):
        return (f"M{cx - r:.3f} {cy:.3f}a{r:.3f} {r:.3f} 0 1 {sweep} {2 * r:.3f} 0"
                f"a{r:.3f} {r:.3f} 0 1 {sweep} {-2 * r:.3f} 0Z")
    # opposite winding so the inner circle cuts a hole under nonzero fill
    return circ(r_out, 0) + circ(r_in, 1)


def wordmark(x, baseline, size):
    """'kolekto' in Manrope ExtraBold, tracked -0.02em, with both o's redrawn
    as true geometric rings whose stroke equals the l-stem, echoing the symbol.
    Returns (d, width, x_height)."""
    m = manrope()
    ob = m.bounds("o")
    lb = m.bounds("l")
    stem = lb[2] - lb[0]
    cx_rel = (ob[0] + ob[2]) / 2
    cy_rel = (ob[1] + ob[3]) / 2
    r_out = (ob[3] - ob[1]) / 2

    def o(ox, base, sc):
        return ring_path(ox + cx_rel * sc, base - cy_rel * sc, r_out * sc, (r_out - stem) * sc)

    d, w = m.text("kolekto", x, baseline, size, tracking=-0.02, replace={"o": o})
    xh = (ob[3] - ob[1]) * size / m.upm
    return d, w, xh


def svg_doc(w, h, body, title="Kolekto", bg=None):
    bgr = f'<rect width="{w}" height="{h}" fill="{bg}"/>' if bg else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
            f'viewBox="0 0 {w} {h}" role="img" aria-label="{title}"><title>{title}</title>'
            f'{bgr}{body}</svg>\n')


# ------------------------------------------------- Brand Book chevron mark --
# Exact geometry of the canvas component KolektoMark (variant "a", rounded):
# 120 grid, stroke 16, round caps/joins; tile radius 30 (25%).

def mark_paths(fg="#FFFFFF", accent="#E5A230", compact=False):
    p = [f'<path d="M64 28L34 58L70 94" stroke="{fg}"/>']
    if not compact:
        p.append(f'<path d="M25.03 82.97L43.03 100.97" stroke="{fg}"/>')
    p.append(f'<path d="M67.97 57.97L82.97 42.97" stroke="{accent}"/>')
    return "".join(p)


def mark_group(x, y, size, tile="#047857", fg="#FFFFFF", accent="#E5A230",
               compact=False, radius=30):
    s = size / 120
    has_tile = tile not in (None, "none")
    cx, cy = (58.5, 61) if compact else (54.5, 64.5)
    sc = (0.9 if compact else 0.8) if has_tile else (1.3 if compact else 1.22)
    out = [f'<g transform="translate({x:.2f} {y:.2f}) scale({s:.5f})">']
    if has_tile:
        out.append(f'<rect width="120" height="120" rx="{radius}" fill="{tile}"/>')
    out.append(f'<g transform="translate(60 60) scale({sc}) translate({-cx} {-cy})" fill="none" '
               f'stroke-width="16" stroke-linecap="round" stroke-linejoin="round">')
    out.append(mark_paths(fg, accent, compact))
    out.append("</g></g>")
    return "".join(out)


def wordmark_title(x, baseline, size):
    """'Kolekto' as in the Brand Book: Manrope ExtraBold, tracking -0.045em,
    outlined to paths so it is never retyped. Returns (d, width, cap_height)."""
    m = manrope()
    d, w = m.text("Kolekto", x, baseline, size, tracking=-0.045)
    kb = m.bounds("K")
    return d, w, kb[3] * size / m.upm
