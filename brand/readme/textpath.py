"""Draw text as SVG outlines in the Allo font (shaped by HarfBuzz), so the README images
look the same on GitHub, which shows SVGs as images without web fonts.

Rebuild: pip install fonttools brotli uharfbuzz
         python3 brand/readme/banner.py && python3 brand/readme/diagram.py
"""
import io
from functools import lru_cache
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
import uharfbuzz as hb

import os
FONT = os.path.join(os.path.dirname(__file__), "..", "fonts", "allo-latin.woff2")


@lru_cache(None)
def _font(wght):
    f = TTFont(FONT)
    inst = instancer.instantiateVariableFont(f, {"wght": wght})
    buf = io.BytesIO()
    inst.flavor = None
    inst.save(buf)
    data = buf.getvalue()
    tt = TTFont(io.BytesIO(data))
    face = hb.Face(data)
    return tt, hb.Font(face), tt["head"].unitsPerEm


def measure(text, size, wght=400, track=0.0):
    return _shape(text, size, wght, track)[1]


def _shape(text, size, wght, track):
    tt, font, upem = _font(wght)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    scale = size / upem
    glyphs = []
    x = 0.0
    order = tt.getGlyphOrder()
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        glyphs.append((order[info.codepoint], x + pos.x_offset * scale, pos.y_offset * scale))
        x += pos.x_advance * scale + track * size
    width = x - track * size if text else 0
    return glyphs, width


class Glyphs:
    """Collect each glyph once in <defs> and place it with <use>, to keep the SVG small."""

    def __init__(self, prefix="g"):
        self.defs = {}
        self.prefix = prefix

    def text(self, text, x, y, size, wght=400, track=0.0, fill="#000", anchor="start"):
        tt, _, upem = _font(wght)
        glyphs, width = _shape(text, size, wght, track)
        if anchor == "middle":
            x -= width / 2
        elif anchor == "end":
            x -= width
        s = size / upem
        gs = tt.getGlyphSet()
        uses = []
        for name, gx, gy in glyphs:
            key = (wght, name)
            if key not in self.defs:
                pen = SVGPathPen(gs, ntos=lambda v: f"{v:.0f}")
                gs[name].draw(pen)
                d = pen.getCommands()
                self.defs[key] = (f"{self.prefix}{len(self.defs)}", d)
            gid, d = self.defs[key]
            if not d:
                continue
            uses.append(f'<use href="#{gid}" transform="translate({x + gx:.1f} {y - gy:.1f}) scale({s:.5f} {-s:.5f})"/>')
        return f'<g fill="{fill}">{"".join(uses)}</g>', width

    def defs_svg(self):
        return "".join(f'<path id="{gid}" d="{d}"/>' for gid, d in self.defs.values() if d)
