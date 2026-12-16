"""Build the README banner and architecture diagram as static SVGs.

Text is drawn as outlines from Allo (brand/fonts), so the images look the same
everywhere, with no font loading and no script. GitHub shows the light or dark
file through <picture> in README.md.

    pip install uharfbuzz fonttools brotli
    python3 brand/readme/build.py
"""

from pathlib import Path

import io

import uharfbuzz as hb
from fontTools.ttLib import TTFont

HERE = Path(__file__).parent
FONT = HERE.parent / "fonts" / "allo-latin.woff2"

THEMES = {
    "light": dict(bg="#FFFFFF", soft="#FAFAFA", line="#EAEAEA", ink="#171717", muted="#6B6B6B",
                  edge="#B4B4B4", accent="#7B6CE0", tint="#F4F2FD", tint_line="#DCD6F8", tint_ink="#5B4BC4"),
    "dark": dict(bg="#15141B", soft="#1C1B23", line="#2C2B35", ink="#F2F2F4", muted="#A3A3AD",
                 edge="#5E5D69", accent="#8677E6", tint="#221F33", tint_line="#3D3760", tint_ink="#B3A9F5"),
}

# harfbuzz can't read woff2, so unpack it to TrueType in memory first.
_ttf = TTFont(str(FONT))
_ttf.flavor = None
_bytes = io.BytesIO()
_ttf.save(_bytes)
_face = hb.Face(_bytes.getvalue())
UPEM = _face.upem


class _Pen:
    """Collects one glyph outline in font units, y flipped, as compact relative commands.

    TrueType outlines carry many flat quadratic segments; those become lines, and
    runs of lines in one direction merge into one.
    """

    def __init__(self):
        self.segs = []  # (cmd, points) in absolute integer coords
        self.cur = (0, 0)

    @staticmethod
    def _r(p):
        return (round(p[0]), round(-p[1]))

    def moveTo(self, p):
        self.cur = self._r(p)
        self.segs.append(("M", [self.cur]))

    def lineTo(self, p):
        q = self._r(p)
        if q == self.cur:
            return
        last = self.segs[-1]
        if last[0] == "L":
            a = self.segs[-2][1][-1] if len(self.segs) > 1 else self.cur
            b = last[1][0]
            if (b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) == 0 and \
                    (b[0] - a[0]) * (q[0] - b[0]) + (b[1] - a[1]) * (q[1] - b[1]) >= 0:
                self.segs[-1] = ("L", [q])
                self.cur = q
                return
        self.segs.append(("L", [q]))
        self.cur = q

    def qCurveTo(self, *pts):
        c, q = self._r(pts[0]), self._r(pts[-1])
        a = self.cur
        if abs((c[0] - a[0]) * (q[1] - a[1]) - (c[1] - a[1]) * (q[0] - a[0])) <= 2:
            self.lineTo(pts[-1])
            return
        self.segs.append(("Q", [c, q]))
        self.cur = q

    def curveTo(self, *pts):
        ps = [self._r(p) for p in pts]
        self.segs.append(("C", ps))
        self.cur = ps[-1]

    def closePath(self):
        self.segs.append(("Z", []))

    @property
    def d(self):
        out, cx, cy, start = [], 0, 0, (0, 0)
        for cmd, ps in self.segs:
            if cmd == "Z":
                out.append("z")
                cx, cy = start
                continue
            rel = " ".join(f"{x - cx} {y - cy}" for x, y in ps)
            out.append(cmd.lower() + rel)
            cx, cy = ps[-1]
            if cmd == "M":
                start = ps[0]
        return "".join(out).replace(" -", "-")


class Glyphs:
    """Each glyph is drawn once in <defs> and placed with <use>, which keeps files small."""

    def __init__(self):
        self.defs = {}

    def text(self, s, x, y, size, fill, wght=400, anchor="start", track=0.0):
        """Shape s with Allo and return (svg, width) with the baseline at y."""
        font = hb.Font(_face)
        font.set_variations({"wght": wght, "opsz": max(9, min(32, size * 0.75))})
        buf = hb.Buffer()
        buf.add_str(s)
        buf.guess_segment_properties()
        hb.shape(font, buf, {"kern": True, "liga": True})
        scale = size / UPEM
        trk = track * UPEM
        width = sum(p.x_advance + trk for p in buf.glyph_positions) - trk
        x0 = x - (width * scale if anchor == "end" else width * scale / 2 if anchor == "middle" else 0)
        pen_x, uses = 0.0, []
        for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
            gid = f"g{info.codepoint}w{wght}o{round(max(9, min(32, size * 0.75)))}"
            if gid not in self.defs:
                pen = _Pen()
                font.draw_glyph_with_pen(info.codepoint, pen)
                self.defs[gid] = "".join(pen.d)
            if self.defs[gid]:
                gx = x0 + (pen_x + pos.x_offset) * scale
                gy = y - pos.y_offset * scale
                uses.append(f'<use href="#{gid}" x="{gx / scale:.0f}" y="{gy / scale:.0f}"/>')
            pen_x += pos.x_advance + trk
        svg = f'<g fill="{fill}" transform="scale({scale:.5f})">{"".join(uses)}</g>'
        return svg, width * scale

    def svg_defs(self):
        return "".join(f'<path id="{k}" d="{d}"/>' for k, d in self.defs.items() if d)


FLOWER = """M230 128C268 112 318 190 341 268C350 200 377 126 410 122C446 119 455 182 448 244C446 264 444 280 441 295C480 254 528 226 570 229C605 232 618 266 598 302C576 344 535 386 498 410C545 423 614 480 619 522C624 562 579 571 515 550C540 582 553 624 545 650C532 688 479 678 444 640C427 621 412 600 402 581C390 625 367 668 335 668C304 668 296 620 298 563C266 596 210 620 170 612C128 603 122 570 143 535C155 515 171 499 186 489C138 487 90 456 87 409C84 357 142 325 229 343C202 287 190 220 197 180C202 151 213 134 230 128Z"""


def flower(x, y, h, color):
    s = h / 570
    return f"""<g transform="translate({x - 80 * s:.1f} {y - 110 * s:.1f}) scale({s:.4f})">
<path fill="{color}" d="{FLOWER}"/>
<g transform="translate(298 411) rotate(-22)"><ellipse rx="31" ry="45" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="38" fill="#0B0713"/></g>
<circle cx="307" cy="387" r="7.5" fill="#fff"/>
<g transform="translate(418 391) rotate(-20)"><ellipse rx="31" ry="46" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="39" fill="#0B0713"/></g>
<circle cx="427" cy="366" r="8" fill="#fff"/>
<path d="M356 450C359 465 377 467 380 449" fill="none" stroke="#0B0713" stroke-width="7" stroke-linecap="round"/>
</g>"""


def card(w, h, t, title):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img">'
            f"<title>{title}</title>"
            f'<defs><clipPath id="c"><rect width="{w}" height="{h}" rx="24"/></clipPath></defs>'
            f'<g clip-path="url(#c)"><rect width="{w}" height="{h}" fill="{t["bg"]}"/>')


def card_end(w, h, t, glyphs, accent=False):
    border = f'<rect x=".5" y=".5" width="{w - 1}" height="{h - 1}" rx="23.5" fill="none" stroke="{t["line"]}"/>'
    bar = f'<rect y="{h - 10}" width="{w}" height="10" fill="{t["accent"]}" clip-path="url(#c)"/>' if accent else ""
    return f"</g><defs>{glyphs.svg_defs()}</defs>{border}{bar}</svg>\n"


def banner(t):
    w, h = 1200, 420
    text = (g := Glyphs()).text
    out = [card(w, h, t, "Scoop: a market intelligence analyst you text on iMessage")]
    out.append(flower(104, 78, 264, t["accent"]))
    out.append(text("Scoop", 452, 208, 128, t["ink"], wght=650, track=-0.04)[0])
    out.append(text("A market intelligence analyst", 456, 274, 38, t["muted"], track=-0.01)[0])
    out.append(text("you text on iMessage.", 456, 322, 38, t["muted"], track=-0.01)[0])
    out.append(card_end(w, h, t, g, accent=True))
    return "".join(out)


# Architecture diagram: same flow as the Mermaid chart it replaces.
NODES = {  # key: (cx, cy, w, lines, style)
    "phone": (110, 110, 170, ["iPhone", "iMessage"], "plain"),
    "keiki": (390, 110, 170, ["Keiki"], "plain"),
    "turn": (880, 110, 210, ["Worker", "/keiki/turn"], "key"),
    "llm": (635, 236, 200, ["OpenCode models"], "plain"),
    "d1": (635, 318, 120, ["D1"], "store"),
    "monid": (110, 444, 170, ["Monid"], "plain"),
    "scan": (390, 444, 170, ["Scan jobs"], "key"),
    "queue": (880, 444, 170, ["Queue"], "store"),
    "tick": (1100, 444, 160, ["Self-tick", "every 30 min"], "plain"),
}
H1, H2 = 56, 70  # node height for one and two lines


def box(k):
    cx, cy, w, lines, _ = NODES[k]
    h = H2 if len(lines) > 1 else H1
    return cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2


def diagram(t):
    w, h = 1200, 540
    text = (g := Glyphs()).text
    out = [card(w, h, t, "How Scoop works: iMessage through Keiki to a Cloudflare Worker, with background scans")]
    out.append(f'<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" '
               f'orient="auto-start-reverse"><path d="M0 1L9 5L0 9z" fill="{t["edge"]}"/></marker></defs>')

    labels = []

    def edge(p, q, label=None, at=0.5, both=False, dx=0, dy=0, anchor="middle"):
        start = ' marker-start="url(#a)"' if both else ""
        out.append(f'<path d="M{p[0]} {p[1]}L{q[0]} {q[1]}" stroke="{t["edge"]}" stroke-width="1.6" fill="none"'
                   f' marker-end="url(#a)"{start}/>')
        if label:
            mx = p[0] + (q[0] - p[0]) * at + dx
            my = p[1] + (q[1] - p[1]) * at + dy
            labels.append((label, mx, my, anchor))

    L, T, R, B = 0, 1, 2, 3
    b = {k: box(k) for k in NODES}
    gap = 4  # arrow tip stops just short of the box
    # Conversation
    edge((b["phone"][R] + gap, 110), (b["keiki"][L] - gap, 110), both=True)
    edge((b["keiki"][R] + gap, 96), (b["turn"][L] - gap, 96), "signed turn, push mode", dy=-14)
    edge((b["turn"][L] - gap, 124), (b["keiki"][R] + gap, 124), "reply bubbles, typing, tapbacks", dy=22)
    edge((800, b["turn"][B] + gap), (b["llm"][R] - 30, b["llm"][T] - gap), "model + tools", dx=-78, dy=4)
    edge((850, b["turn"][B] + gap), (b["d1"][R] + gap, 318))
    edge((880, b["turn"][B] + gap), (880, b["queue"][T] - gap), "start scan", at=0.62, dx=10, anchor="start")
    # Scans
    edge((b["tick"][L] - gap, 444), (b["queue"][R] + gap, 444))
    edge((b["queue"][L] - gap, 444), (b["scan"][R] + gap, 444))
    edge((b["scan"][L] - gap, 444), (b["monid"][R] + gap, 444))
    labels.append(("reddit, news, web,", 110, 497, "middle"))
    labels.append(("X, AI engines", 110, 518, "middle"))
    edge((430, b["scan"][T] - gap), (b["llm"][L] + 30, b["llm"][T] + H1 + gap), "tag, detect, write", at=0.45, dx=-14,
         anchor="end")
    edge((470, b["scan"][T] - gap), (b["d1"][L] - gap, 318))
    edge((350, b["scan"][T] - gap), (350, b["keiki"][B] + gap), "notice: findings ready", at=0.5, dx=-12,
         anchor="end")

    for k, (cx, cy, bw, lines, style) in NODES.items():
        x0, y0, x1, y1 = b[k]
        fill, stroke, ink = t["soft"], t["line"], t["ink"]
        if style == "key":
            fill, stroke, ink = t["tint"], t["tint_line"], t["tint_ink"]
        rx = 28 if style == "store" else 12
        out.append(f'<rect x="{x0}" y="{y0}" width="{bw}" height="{y1 - y0}" rx="{rx}" fill="{fill}" stroke="{stroke}"'
                   ' stroke-width="1.2"/>')
        if len(lines) == 1:
            out.append(text(lines[0], cx, cy + 6.5, 19, ink, wght=600, anchor="middle")[0])
        else:
            out.append(text(lines[0], cx, cy - 3, 19, ink, wght=600, anchor="middle")[0])
            out.append(text(lines[1], cx, cy + 20, 15, t["muted"], anchor="middle")[0])

    # Edge labels sit on a pill in the card color so lines never run through text.
    for s, x, y, anchor in labels:
        path, tw = text(s, 0, 0, 14.5, t["muted"])
        x0 = x - tw / 2 if anchor == "middle" else x - tw if anchor == "end" else x
        out.append(f'<rect x="{x0 - 6:.1f}" y="{y - 13:.1f}" width="{tw + 12:.1f}" height="21" rx="10.5" fill="{t["bg"]}"/>')
        out.append(text(s, x0, y + 2.5, 14.5, t["muted"])[0])

    out.append(card_end(w, h, t, g))
    return "".join(out)


if __name__ == "__main__":
    for name, t in THEMES.items():
        (HERE / f"banner-{name}.svg").write_text(banner(t))
        (HERE / f"how-it-works-{name}.svg").write_text(diagram(t))
    print("wrote", sorted(p.name for p in HERE.glob("*.svg")))
