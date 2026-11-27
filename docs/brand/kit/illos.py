"""Kolekto illustration set, drawn only from the Brand Book's graphic language:
The Bar (a pill at the mark's stroke weight, horizontal or 45 degrees),
The Count (one dot per contributor: filled = paid, outlined = pending,
gold = most recent) and the mark itself. No people, coins or wallets.
Each function returns (width, height, svg_body). Colours go through c(role)
so the same source emits hex SVG files and CSS-variable React components."""
import math
from kit import c, PALETTE, mark_paths

PALETTE.update({
    "warning": "#B54708", "warningbg": "#FDEBD8",
    "info": "#1F5F8B", "infobg": "#E4EEF6",
    "danger": "#B42318", "dangerbg": "#FDE8E6",
})


def pill(x, y, w, h, role, rot=0, opacity=None, dashed=False):
    r = h / 2
    t = f' transform="rotate({rot} {x + w / 2:.1f} {y + h / 2:.1f})"' if rot else ""
    o = f' opacity="{opacity}"' if opacity is not None else ""
    if dashed:
        return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="none" stroke="{c(role)}" '
                f'stroke-width="2" stroke-dasharray="5 5"{t}{o}/>')
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{c(role)}"{t}{o}/>'


def dot(cx, cy, r, role, outline=False, dashed=False):
    if outline:
        da = ' stroke-dasharray="3 3"' if dashed else ""
        return f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r - 1.25:.1f}" fill="none" stroke="{c(role)}" stroke-width="2.5"{da}/>'
    return f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r}" fill="{c(role)}"/>'


def circle(cx, cy, r, role):
    return f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{c(role)}"/>'


def ring_of_dots(cx, cy, R, n, r, states):
    """states: list of 'paid' | 'pending' | 'gold' | 'empty' per dot, clockwise from top."""
    out = []
    for i in range(n):
        a = -math.pi / 2 + i * 2 * math.pi / n
        x, y = cx + R * math.cos(a), cy + R * math.sin(a)
        st = states[i]
        if st == "paid":
            out.append(dot(x, y, r, "emerald"))
        elif st == "gold":
            out.append(dot(x, y, r, "gold"))
        elif st == "pending":
            out.append(dot(x, y, r, "warning", outline=True))
        else:
            out.append(dot(x, y, r, "stonelight", outline=True, dashed=True))
    return "".join(out)


def check(cx, cy, s, role, w=None):
    w = w or s * 0.22
    return (f'<path d="M{cx - s * .42:.1f} {cy + s * .02:.1f}L{cx - s * .12:.1f} {cy + s * .3:.1f}L{cx + s * .44:.1f} {cy - s * .28:.1f}" '
            f'fill="none" stroke="{c(role)}" stroke-width="{w:.1f}" stroke-linecap="round" stroke-linejoin="round"/>')


def mark(x, y, size, fg="emerald", accent="gold", compact=False):
    s = size / 120
    cx, cy = (58.5, 61) if compact else (54.5, 64.5)
    return (f'<g transform="translate({x} {y}) scale({s:.4f}) translate(60 60) scale(1.22) translate({-cx} {-cy})" '
            f'fill="none" stroke-width="16" stroke-linecap="round" stroke-linejoin="round">'
            f'{mark_paths(c(fg), c(accent), compact)}</g>')


def card(x, y, w, h, role="white", r=16, stroke=True):
    st = f' stroke="{c("warmline")}" stroke-width="2"' if stroke else ""
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{c(role)}"{st}/>'


# ---------------------------------------------------------------- empty ----

def empty_collections():
    """Nothing collected yet: empty dashed bars, the first contribution (gold)
    arriving at 45 degrees."""
    b = circle(100, 84, 70, "mist")
    b += card(38, 34, 124, 96)
    b += pill(56, 54, 60, 12, "emerald")
    b += pill(56, 76, 88, 12, "stonelight", dashed=True)
    b += pill(56, 98, 70, 12, "stonelight", dashed=True)
    b += pill(132, 22, 40, 14, "gold", rot=-45)
    return 200, 160, b


def empty_members():
    """One person counted, others yet to join."""
    b = circle(100, 82, 70, "mist")
    states = ["paid"] + ["empty"] * 4
    xs = [52, 76, 100, 124, 148]
    for x, st in zip(xs, states):
        b += dot(x, 82, 10, "emerald") if st == "paid" else dot(x, 82, 10, "stonelight", outline=True, dashed=True)
    b += pill(140, 40, 34, 12, "gold", rot=-45)
    b += pill(62, 112, 76, 10, "white")
    return 200, 160, b


def empty_activity():
    """A fresh record: ruled lines waiting to be written."""
    b = circle(100, 84, 70, "mist")
    b += card(44, 26, 112, 112)
    b += pill(60, 44, 44, 10, "evergreen")
    for i, w in enumerate([80, 64, 72, 54]):
        b += f'<rect x="60" y="{68 + i * 16}" width="{w}" height="4" rx="2" fill="{c("warmline")}"/>'
    b += pill(126, 108, 44, 10, "gold", rot=-45)
    return 200, 160, b


def empty_notifications():
    """A quiet phone: nothing waiting."""
    b = circle(100, 84, 70, "mist")
    b += f'<rect x="70" y="22" width="60" height="112" rx="14" fill="{c("white")}" stroke="{c("evergreen")}" stroke-width="3"/>'
    b += pill(90, 30, 20, 5, "evergreen")
    b += pill(82, 62, 36, 8, "stonelight", dashed=True)
    b += pill(82, 80, 28, 8, "stonelight", dashed=True)
    b += dot(100, 116, 6, "emerald")
    return 200, 160, b


def empty_obligations():
    """A neat checklist, one item already done."""
    b = circle(100, 84, 70, "mist")
    b += card(46, 28, 108, 108)
    rows = [("done", 52), ("todo", 80), ("todo", 108)]
    for st, y in rows:
        if st == "done":
            b += dot(68, y, 9, "emerald") + check(68, y, 10, "white", 2.4)
        else:
            b += dot(68, y, 9, "stonelight", outline=True)
        b += f'<rect x="86" y="{y - 3}" width="{52 if st == "done" else 46}" height="6" rx="3" fill="{c("evergreen" if st == "done" else "warmline")}"/>'
    return 200, 160, b


# -------------------------------------------------------------- payment ----

def payment_received():
    """The circle closes: every dot counted, the last one gold."""
    b = circle(80, 80, 72, "mist")
    b += ring_of_dots(80, 80, 50, 10, 7, ["paid"] * 9 + ["gold"])
    b += dot(80, 80, 24, "emerald") + check(80, 80, 24, "white", 5)
    return 160, 160, b


def payment_pending():
    """Waiting: some dots counted, the rest outlined in burnt orange."""
    b = circle(80, 80, 72, "warningbg")
    b += ring_of_dots(80, 80, 50, 10, 7, ["paid"] * 6 + ["pending"] * 4)
    b += f'<circle cx="80" cy="80" r="22" fill="{c("white")}" stroke="{c("warning")}" stroke-width="4"/>'
    b += f'<path d="M80 66V80L90 87" fill="none" stroke="{c("warning")}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>'
    return 160, 160, b


def payment_review():
    """Being checked: a lens over one line of the record."""
    b = circle(80, 80, 72, "infobg")
    b += card(34, 40, 76, 82, r=12)
    for i, w in enumerate([44, 52, 36, 48]):
        b += f'<rect x="46" y="{56 + i * 16}" width="{w}" height="5" rx="2.5" fill="{c("info" if i == 1 else "warmline")}"/>'
    b += f'<circle cx="98" cy="82" r="20" fill="{c("white")}" fill-opacity="0.6" stroke="{c("info")}" stroke-width="6"/>'
    b += f'<path d="M112 96L128 112" stroke="{c("info")}" stroke-width="8" stroke-linecap="round"/>'
    return 160, 160, b


def payment_failed():
    """Did not go through: the bar is broken, calmly."""
    b = circle(80, 80, 72, "dangerbg")
    b += pill(26, 72, 50, 16, "stone", rot=-12)
    b += pill(86, 72, 50, 16, "stone", rot=12)
    b += f'<path d="M74 104L86 116M86 104L74 116" stroke="{c("danger")}" stroke-width="4" stroke-linecap="round"/>'
    return 160, 160, b


def payment_timeout():
    """Timed out: no money moved, neutral."""
    b = circle(80, 80, 72, "mist")
    b += ring_of_dots(80, 80, 50, 10, 7, ["empty"] * 10)
    b += f'<circle cx="80" cy="80" r="22" fill="{c("white")}" stroke="{c("stone")}" stroke-width="4"/>'
    b += f'<path d="M80 66V80L90 87" fill="none" stroke="{c("stone")}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>'
    return 160, 160, b


def goal_reached():
    """The gold moment: every bar full, the total bar turns gold."""
    b = f'<rect x="0" y="0" width="240" height="160" rx="24" fill="{c("honey")}"/>'
    for i, w in enumerate([120, 92, 140, 104]):
        b += pill(40, 30 + i * 20, w, 12, "emerald")
    b += pill(40, 114, 160, 16, "gold")
    for x, y, rot, role in [(190, 34, -45, "gold"), (206, 60, 30, "emerald"), (176, 70, -20, "gold"),
                            (24, 22, 45, "emerald"), (210, 94, -60, "evergreen")]:
        b += pill(x, y, 16, 6, role, rot=rot)
    return 240, 160, b


def not_found():
    """A path that loops back home (the mark's tile)."""
    b = circle(120, 92, 82, "mist")
    b += (f'<path d="M30 140C60 140 70 100 110 104C150 108 160 150 196 124C220 106 196 76 172 86" '
          f'fill="none" stroke="{c("evergreen")}" stroke-width="4" stroke-linecap="round" stroke-dasharray="2 10"/>')
    b += f'<rect x="150" y="34" width="48" height="48" rx="12" fill="{c("emerald")}"/>'
    s = 48 / 120
    b += (f'<g transform="translate(150 34) scale({s}) translate(60 60) scale(0.8) translate(-54.5 -64.5)" fill="none" '
          f'stroke-width="16" stroke-linecap="round" stroke-linejoin="round">{mark_paths(c("white"), c("gold"))}</g>')
    b += dot(30, 140, 7, "gold")
    return 240, 180, b


def verification():
    """A badge stamped on the record."""
    b = circle(80, 80, 72, "mist")
    b += card(30, 34, 84, 96, r=12)
    for i, w in enumerate([48, 56, 40]):
        b += f'<rect x="42" y="{52 + i * 16}" width="{w}" height="5" rx="2.5" fill="{c("warmline")}"/>'
    pts = []
    for i in range(24):
        a = i * math.pi / 12
        r = 28 if i % 2 == 0 else 24
        pts.append(f"{106 + r * math.cos(a):.1f},{100 + r * math.sin(a):.1f}")
    b += f'<polygon points="{" ".join(pts)}" fill="{c("emerald")}"/>'
    b += check(106, 100, 22, "white", 5)
    return 160, 160, b


# ------------------------------------------------------- small / spot ------

def welcome_collection():
    b = circle(48, 48, 46, "mist")
    b += pill(22, 30, 40, 9, "emerald") + pill(22, 44, 52, 9, "emerald") + pill(22, 58, 32, 9, "stonelight", dashed=True)
    b += pill(58, 58, 22, 9, "gold", rot=-45)
    return 96, 96, b


def welcome_community():
    b = circle(48, 48, 46, "mist")
    b += ring_of_dots(48, 48, 26, 8, 6, ["paid"] * 7 + ["gold"])
    b += dot(48, 48, 9, "evergreen")
    return 96, 96, b


def purpose_dues():
    b = f'<rect x="12" y="14" width="40" height="38" rx="8" fill="{c("white")}" stroke="{c("evergreen")}" stroke-width="3"/>'
    b += pill(12, 14, 40, 10, "evergreen") + pill(20, 8, 4, 10, "evergreen") + pill(40, 8, 4, 10, "evergreen")
    b += check(32, 37, 16, "emerald", 4)
    return 64, 64, b


def purpose_contribution():
    b = ring_of_dots(32, 32, 20, 8, 5, ["paid"] * 7 + ["gold"])
    b += dot(32, 32, 7, "evergreen")
    return 64, 64, b


def purpose_event():
    b = (f'<path d="M10 20a6 6 0 0 1 6-6h32a6 6 0 0 1 6 6v6a6 6 0 0 0 0 12v6a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6v-6a6 6 0 0 0 0-12z" '
         f'fill="{c("mist")}" stroke="{c("evergreen")}" stroke-width="3" stroke-linejoin="round"/>')
    b += f'<path d="M24 22V42" stroke="{c("evergreen")}" stroke-width="2.5" stroke-dasharray="3 3"/>'
    b += pill(32, 26, 14, 5, "emerald") + pill(32, 34, 10, 5, "gold")
    return 64, 64, b


def purpose_fundraiser():
    b = pill(12, 44, 20, 9, "emerald") + pill(12, 32, 30, 9, "emerald") + pill(12, 20, 40, 9, "gold")
    return 64, 64, b


def purpose_items():
    b = f'<rect x="10" y="22" width="40" height="28" rx="6" fill="{c("honey")}" stroke="{c("golddark")}" stroke-width="2.5"/>'
    b += f'<rect x="16" y="14" width="40" height="28" rx="6" fill="{c("mist")}" stroke="{c("evergreen")}" stroke-width="2.5"/>'
    for i in range(3):
        b += f'<path d="M{22 + i * 10} 34l6-6" stroke="{c("emerald")}" stroke-width="3" stroke-linecap="round"/>'
    return 64, 64, b


def purpose_other():
    return 64, 64, dot(16, 32, 6, "emerald") + dot(32, 32, 6, "emerald") + dot(48, 32, 6, "gold")


# --------------------------------------------------------------- hero ------

def hero():
    """Landing hero: a collection on a phone, held in a circle of contributors."""
    W, H = 560, 420
    b = circle(280, 210, 200, "mist")
    states = ["paid"] * 13 + ["gold"] + ["pending"] * 4
    b += ring_of_dots(280, 210, 180, 18, 11, states)
    # phone, kept inside the ring
    b += f'<rect x="206" y="66" width="148" height="288" rx="26" fill="{c("white")}" stroke="{c("evergreen")}" stroke-width="5"/>'
    b += pill(260, 77, 40, 7, "evergreen")
    b += f'<rect x="222" y="100" width="116" height="60" rx="12" fill="{c("emerald")}"/>'
    b += (f'<g transform="translate(232 110) scale(0.17) translate(60 60) scale(0.8) translate(-54.5 -64.5)" fill="none" stroke-width="16" '
          f'stroke-linecap="round" stroke-linejoin="round">{mark_paths(c("white"), c("gold"))}</g>')
    b += pill(262, 116, 62, 7, "white", opacity=0.9) + pill(262, 130, 40, 5, "white", opacity=0.6)
    b += pill(222, 174, 80, 12, "ink") + pill(222, 196, 116, 9, "warmline")
    b += f'<rect x="222" y="196" width="86" height="9" rx="4.5" fill="{c("emerald")}"/>'
    for i in range(3):
        y = 222 + i * 26
        b += dot(232, y + 7, 8, "emerald" if i < 2 else "warning", outline=(i == 2))
        b += pill(248, y + 3, 52 + (i % 2) * 16, 7, "warmline") + pill(308, y + 3, 30, 7, "evergreen")
    b += pill(222, 308, 116, 30, "emerald")
    return W, H, b


ALL = {
    "empty-collections": empty_collections, "empty-members": empty_members,
    "empty-activity": empty_activity, "empty-notifications": empty_notifications,
    "empty-obligations": empty_obligations,
    "payment-received": payment_received, "payment-pending": payment_pending,
    "payment-review": payment_review, "payment-failed": payment_failed,
    "payment-timeout": payment_timeout,
    "goal-reached": goal_reached, "not-found": not_found, "verification": verification,
    "welcome-collection": welcome_collection, "welcome-community": welcome_community,
    "purpose-dues": purpose_dues, "purpose-contribution": purpose_contribution,
    "purpose-event": purpose_event, "purpose-fundraiser": purpose_fundraiser,
    "purpose-items": purpose_items, "purpose-other": purpose_other,
    "hero": hero,
}
