import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from textpath import Glyphs, measure

G = Glyphs("d")
PURPLE = "#7B6CE0"
INK = "#171717"
MUTED = "#6B6B6B"
LINE = "#A89FEA"
W, H = 1280, 600
BW, BH = 200, 84
cols = {"A": 124, "B": 378, "C": 632, "D": 886, "E": 1140}
rows = {1: 170, 2: 410}

nodes = {
    "phone": ("A", 1, "iPhone", "you text Scoop", "#FFFFFF"),
    "keiki": ("B", 1, "Keiki", "iMessage line, signed push", "#FFFFFF"),
    "turn": ("C", 1, "Worker /keiki/turn", "chat loop with a turn budget", "#F3F1FE"),
    "llm": ("D", 1, "OpenCode models", "chat, tagging, write-ups", "#FFFFFF"),
    "d1": ("E", 1, "D1", "profile, mentions, findings", "#FFFFFF"),
    "queue": ("C", 2, "Queue", "self-tick every 30 min", "#F3F1FE"),
    "scan": ("D", 2, "Scan jobs", "warm, fast, AI, deep passes", "#F3F1FE"),
    "monid": ("E", 2, "Monid", "reddit, news, web, X, AI", "#FFFFFF"),
}


def box(k):
    c, r, *_ = nodes[k]
    x, y = cols[c], rows[r]
    return x - BW / 2, y - BH / 2, x + BW / 2, y + BH / 2, x, y


out = []
a = out.append
a(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="How Scoop works: iPhone to Keiki to a Cloudflare Worker that runs the chat on OpenCode models and stores state in D1; the Worker starts scans on a Queue, scan jobs pull reddit, news, web, X and AI engine answers from Monid, tag and write findings with OpenCode, store them in D1, and send a notice back through Keiki.">')
a("<title>How Scoop works</title>")
a("<defs>__GLYPHS__")
a(f'<marker id="ah" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M1 1.5 L8.5 5 L1 8.5" fill="none" stroke="{PURPLE}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker>')
a('<filter id="sh" x="-10%" y="-20%" width="120%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#2A1F6B" flood-opacity="0.07"/></filter>')
a('<pattern id="dots" width="28" height="28" patternUnits="userSpaceOnUse"><circle cx="14" cy="14" r="1.2" fill="#ECE9FA"/></pattern>')
a('<clipPath id="card"><rect width="1280" height="600" rx="24"/></clipPath>')
a("</defs>")
a('<g clip-path="url(#card)">')
a(f'<rect width="{W}" height="{H}" fill="#FDFCFF"/><rect width="{W}" height="{H}" fill="url(#dots)"/>')


def path(d, both=False, dash=False):
    extra = ' stroke-dasharray="6 6"' if dash else ""
    start = ' marker-start="url(#ah)"' if both else ""
    a(f'<path d="{d}" fill="none" stroke="{LINE}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"{extra}{start} marker-end="url(#ah)"/>')


def label(t, x, y, anchor="middle", fill=MUTED, size=14, pad=True):
    w = measure(t, size, 480)
    x0 = x - w / 2 if anchor == "middle" else (x - w if anchor == "end" else x)
    if pad:
        a(f'<rect x="{x0 - 8:.1f}" y="{y - size - 1:.1f}" width="{w + 16:.1f}" height="{size + 10}" rx="{(size + 10) / 2}" fill="#FDFCFF"/>')
    el, _ = G.text(t, x, y, size, 480, fill=fill, anchor=anchor)
    a(el)


# edges first, so boxes sit on top
r = lambda k: box(k)
p1, k1, t1, l1, d1 = r("phone"), r("keiki"), r("turn"), r("llm"), r("d1")
q2, s2, m2 = r("queue"), r("scan"), r("monid")
g = 4  # gap between arrow tip and box
yc = rows[1]
path(f"M {p1[2] + g} {yc} L {k1[0] - g} {yc}", both=True)
path(f"M {k1[2] + g} {yc} L {t1[0] - g} {yc}", both=True)
path(f"M {t1[2] + g} {yc} L {l1[0] - g} {yc}", both=True)
# turn -> D1, over the top
ytop = 62
path(f"M {t1[4] + 40} {t1[1] - g} L {t1[4] + 40} {ytop + 14} Q {t1[4] + 40} {ytop} {t1[4] + 54} {ytop} L {d1[4] - 14} {ytop} Q {d1[4]} {ytop} {d1[4]} {ytop + 14} L {d1[4]} {d1[1] - g}", both=True)
label("reads and writes state", (t1[4] + d1[4]) / 2 + 20, ytop + 5)
# turn -> queue
path(f"M {t1[4]} {t1[3] + g} L {q2[4]} {q2[1] - g}")
label("start scan", t1[4] - 14, (t1[3] + q2[1]) / 2 + 5, anchor="end", pad=False)
# queue -> scan
yb = rows[2]
path(f"M {q2[2] + g} {yb} L {s2[0] - g} {yb}")
# scan -> monid
path(f"M {s2[2] + g} {yb} L {m2[0] - g} {yb}")
# scan -> llm (vertical up)
path(f"M {s2[4]} {s2[1] - g} L {l1[4]} {l1[3] + g}", both=True)
label("tag, detect, write", s2[4] - 14, (l1[3] + s2[1]) / 2 - 8, anchor="end", pad=False)
# scan -> D1 (elbow up the right)
xr = s2[2] - 30
ymid = rows[2] - BH / 2 - 34
path(f"M {xr} {s2[1] - g} L {xr} {ymid + 14} Q {xr} {ymid} {xr + 14} {ymid} L {d1[4] - 14} {ymid} Q {d1[4]} {ymid} {d1[4]} {ymid - 14} L {d1[4]} {d1[3] + g}")
label("store", (xr + d1[4]) / 2 + 10, ymid + 5)
# notice: scan -> keiki, under the bottom row
ylow = 528
xs = s2[4] - 40
path(f"M {xs} {s2[3] + g} L {xs} {ylow - 14} Q {xs} {ylow} {xs - 14} {ylow} L {k1[4] + 14} {ylow} Q {k1[4]} {ylow} {k1[4]} {ylow - 14} L {k1[4]} {k1[3] + g}", dash=True)
label("notice: findings ready, so Scoop can text first", (xs + k1[4]) / 2, ylow + 5)

# boxes
for k, (c, rr, title, sub, fill) in nodes.items():
    x0, y0, x1, y1, cx, cy = box(k)
    strokec = "#CFC8F5" if fill != "#FFFFFF" else "#E4E0F5"
    a(f'<g filter="url(#sh)"><rect x="{x0}" y="{y0}" width="{BW}" height="{BH}" rx="16" fill="{fill}" stroke="{strokec}"/></g>')
    el, _ = G.text(title, cx, cy - 4, 19, 620, -0.01, fill=INK, anchor="middle")
    a(el)
    el, _ = G.text(sub, cx, cy + 21, 14, 440, fill=MUTED, anchor="middle")
    a(el)

# legend, bottom left
lx, ly = 54, 392
a(f'<path d="M {lx} {ly} L {lx + 44} {ly}" stroke="{LINE}" stroke-width="2" stroke-linecap="round" marker-end="url(#ah)"/>')
el, _ = G.text("asks and replies", lx + 58, ly + 5, 14, 480, fill=MUTED); a(el)
a(f'<path d="M {lx} {ly + 34} L {lx + 44} {ly + 34}" stroke="{LINE}" stroke-width="2" stroke-dasharray="6 6" stroke-linecap="round" marker-end="url(#ah)"/>')
el, _ = G.text("Scoop texts first", lx + 58, ly + 39, 14, 480, fill=MUTED); a(el)
a("</g>")
a(f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 1}" rx="23.5" fill="none" stroke="#E7E3F8"/>')
a("</svg>")
svg = "\n".join(out).replace("__GLYPHS__", G.defs_svg())
open(os.path.join(os.path.dirname(__file__), "how-it-works.svg"), "w").write(svg)
print("ok", len(svg))
