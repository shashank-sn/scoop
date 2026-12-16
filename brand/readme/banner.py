import os
import sys
sys.path.insert(0, os.path.dirname(__file__))
from textpath import measure, Glyphs
G = Glyphs()

PURPLE = "#7B6CE0"
INK = "#171717"
MUTED = "#6B6B6B"
W, H = 1280, 440

FLOWER = """M 230 128 C 268 112, 318 190, 341 268 C 350 200, 377 126, 410 122 C 446 119, 455 182, 448 244 C 446 264, 444 280, 441 295 C 480 254, 528 226, 570 229 C 605 232, 618 266, 598 302 C 576 344, 535 386, 498 410 C 545 423, 614 480, 619 522 C 624 562, 579 571, 515 550 C 540 582, 553 624, 545 650 C 532 688, 479 678, 444 640 C 427 621, 412 600, 402 581 C 390 625, 367 668, 335 668 C 304 668, 296 620, 298 563 C 266 596, 210 620, 170 612 C 128 603, 122 570, 143 535 C 155 515, 171 499, 186 489 C 138 487, 90 456, 87 409 C 84 357, 142 325, 229 343 C 202 287, 190 220, 197 180 C 202 151, 213 134, 230 128 Z"""
FACE = """<g transform="translate(298 411) rotate(-22)"><ellipse rx="31" ry="45" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="38" fill="#0B0713"/></g>
  <circle cx="307" cy="387" r="7.5" fill="#fff"/>
  <g transform="translate(418 391) rotate(-20)"><ellipse rx="31" ry="46" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="39" fill="#0B0713"/></g>
  <circle cx="427" cy="366" r="8" fill="#fff"/>
  <path d="M 356 450 C 359 465, 377 467, 380 449" fill="none" stroke="#0B0713" stroke-width="7" stroke-linecap="round"/>"""

out = []
a = out.append
a(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Scoop: a market intelligence analyst you text on iMessage. Decisions, not mentions.">')
a('<title>Scoop: a market intelligence analyst you text on iMessage</title>')
a('<defs>')
a('<clipPath id="card"><rect width="1280" height="440" rx="28"/></clipPath>')
a('<pattern id="dots" width="56" height="56" patternUnits="userSpaceOnUse"><g fill="#EEEBFC">'
  '<g transform="translate(14 14)"><ellipse rx="2.4" ry="6.4"/><ellipse rx="2.4" ry="6.4" transform="rotate(60)"/><ellipse rx="2.4" ry="6.4" transform="rotate(120)"/></g>'
  '<circle cx="42" cy="42" r="2.4"/></g></pattern>')
a('<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#E9E5FB"/><stop offset="1" stop-color="#E9E5FB" stop-opacity="0"/></radialGradient>')
a('<linearGradient id="fade" x1="0" x2="1"><stop offset="0" stop-color="#FDFCFF" stop-opacity="1"/><stop offset="0.55" stop-color="#FDFCFF" stop-opacity="0.92"/><stop offset="1" stop-color="#FDFCFF" stop-opacity="0.35"/></linearGradient>')
a('<filter id="shadow" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#2A1F6B" flood-opacity="0.10"/></filter>')
a('__GLYPHS__')
a('</defs>')
a('<g clip-path="url(#card)">')
a(f'<rect width="{W}" height="{H}" fill="#FDFCFF"/>')
a(f'<rect width="{W}" height="{H}" fill="url(#dots)"/>')
a(f'<rect width="{W}" height="{H}" fill="url(#fade)"/>')
a('<circle cx="190" cy="214" r="190" fill="url(#glow)"/>')
# flower
a(f'<g transform="translate(62 72) scale(0.505)"><g transform="translate(-80 -110)"><path fill="{PURPLE}" d="{FLOWER}"/>{FACE}</g></g>')

# wordmark + tagline
tx = 368
el, _ = G.text("Scoop", tx - 4, 206, 132, 650, -0.045, fill=INK)
a(el)
for i, line in enumerate(["A market intelligence analyst", "you text on iMessage."]):
    el, _ = G.text(line, tx, 262 + i * 40, 31, 420, -0.01, fill=MUTED)
    a(el)
# pill
label = "decisions, not mentions"
lw = measure(label, 19, 560, 0.0)
px, py = tx, 334
a(f'<rect x="{px}" y="{py}" width="{lw + 40:.1f}" height="38" rx="19" fill="#EFECFD"/>')
a(f'<circle cx="{px + 19}" cy="{py + 19}" r="4.5" fill="{PURPLE}"/>')
el, _ = G.text(label, px + 31, py + 25.5, 19, 560, fill='#4B3FB0')
a(el)

# iMessage mock: one outgoing bubble, one finding bubble
bx = 832
# outgoing (blue, right aligned)
q = "anyone switching away from mailgun?"
qs = 19
qw = measure(q, qs, 430)
ox2 = 1222
a(f'<g filter="url(#shadow)">')
a(f'<rect x="{ox2 - qw - 36:.1f}" y="70" width="{qw + 36:.1f}" height="46" rx="23" fill="#1E8CFF"/>')
a(f'<path d="M {ox2-14} 104 C {ox2-10} 112, {ox2-2} 116, {ox2+7} 117 C {ox2-3} 118, {ox2-12} 116, {ox2-22} 110 Z" fill="#1E8CFF"/>')
a('</g>')
el, _ = G.text(q, ox2 - 18, 99.5, qs, 430, fill='#fff', anchor="end")
a(el)
# incoming finding bubble
fx, fy, fw, fh = 818, 140, 404, 214
a('<g filter="url(#shadow)">')
a(f'<rect x="{fx}" y="{fy}" width="{fw}" height="{fh}" rx="26" fill="#F1F1F4"/>')
a(f'<path d="M {fx+14} {fy+fh-30} C {fx+10} {fy+fh-12}, {fx+2} {fy+fh-3}, {fx-7} {fy+fh+1} C {fx+5} {fy+fh+2}, {fx+16} {fy+fh-2}, {fx+26} {fy+fh-8} Z" fill="#F1F1F4"/>')
a('</g>')
# target icon instead of emoji
cx, cy = fx + 34, fy + 36
a(f'<circle cx="{cx}" cy="{cy}" r="11" fill="none" stroke="#E5484D" stroke-width="3"/><circle cx="{cx}" cy="{cy}" r="4.5" fill="#E5484D"/>')
rows = [
    ("a prospect wants a mailgun", 21, 640, INK, fx + 56, fy + 43),
    ("alternative, and is shopping now", 21, 640, INK, fx + 24, fy + 72),
]
for t, s, w8, col, x0, y0 in rows:
    el, _ = G.text(t, x0, y0, s, w8, -0.005, fill=col)
    a(el)
lines = [
    ("why", "they're leaving a rival this week", fy + 112),
    ("do", "reply with your deliverability story", fy + 146),
]
for k, v, y0 in lines:
    el, kw = G.text(k, fx + 24, y0, 18, 600, fill=PURPLE)
    a(el)
    el, _ = G.text(v, fx + 24 + 44, y0, 18, 420, fill='#3D3D3D')
    a(el)
el, _ = G.text("reddit.com/r/email/comments/1yhmm7t", fx + 24, fy + 186, 16, 450, fill='#1E6FD9')
a(el)
# delivered label
el, _ = G.text("Scoop · just now", fx + 8, fy + fh + 26, 14, 450, fill='#9A9AA2')
a(el)

a(f'<rect y="{H - 8}" width="{W}" height="8" fill="{PURPLE}"/>')
a('</g>')
a(f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 1}" rx="27.5" fill="none" stroke="#E7E3F8"/>')
a('</svg>')
open(os.path.join(os.path.dirname(__file__), "banner.svg"), "w").write("\n".join(out).replace("__GLYPHS__", G.defs_svg()))
print("ok")
