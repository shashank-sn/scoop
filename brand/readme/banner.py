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
a(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="Scoop: a market intelligence analyst you text on iMessage.">')
a('<title>Scoop: a market intelligence analyst you text on iMessage</title>')
a('<defs>')
a('<clipPath id="card"><rect width="1280" height="440" rx="28"/></clipPath>')
a('<pattern id="dots" width="56" height="56" patternUnits="userSpaceOnUse"><g fill="#EEEBFC">'
  '<g transform="translate(14 14)"><ellipse rx="2.4" ry="6.4"/><ellipse rx="2.4" ry="6.4" transform="rotate(60)"/><ellipse rx="2.4" ry="6.4" transform="rotate(120)"/></g>'
  '<circle cx="42" cy="42" r="2.4"/></g></pattern>')
a('<radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#E9E5FB"/><stop offset="1" stop-color="#E9E5FB" stop-opacity="0"/></radialGradient>')
a('<radialGradient id="fade" cx="0.5" cy="0.5" r="0.5" gradientTransform="translate(0.5 0.5) scale(1 2.2) translate(-0.5 -0.5)"><stop offset="0" stop-color="#FDFCFF" stop-opacity="1"/><stop offset="0.55" stop-color="#FDFCFF" stop-opacity="0.9"/><stop offset="1" stop-color="#FDFCFF" stop-opacity="0.35"/></radialGradient>')
a('__GLYPHS__')
a('</defs>')
a('<g clip-path="url(#card)">')
a(f'<rect width="{W}" height="{H}" fill="#FDFCFF"/>')
a(f'<rect width="{W}" height="{H}" fill="url(#dots)"/>')
a(f'<rect width="{W}" height="{H}" fill="url(#fade)"/>')
# Flower, wordmark and tagline, centered as one group.
# Flower and text ink box before the shift (measured from a render): x 65.5..772, y 71.5..362.5.
tx = 368
lines = ["A market intelligence analyst", "you text on iMessage."]
right = max(tx - 4 + measure("Scoop", 132, 650, -0.045), *(tx + measure(l, 31, 420, -0.01) for l in lines))
left, top, bottom = 65.5, 71.5, 362.5
dx = (W - (right - left)) / 2 - left
dy = (H - (bottom - top)) / 2 - top
a(f'<g transform="translate({dx:.1f} {dy:.1f})">')
a('<circle cx="190" cy="214" r="190" fill="url(#glow)"/>')
a(f'<g transform="translate(62 72) scale(0.505)"><g transform="translate(-80 -110)"><path fill="{PURPLE}" d="{FLOWER}"/>{FACE}</g></g>')
el, _ = G.text("Scoop", tx - 4, 206, 132, 650, -0.045, fill=INK)
a(el)
for i, line in enumerate(lines):
    el, _ = G.text(line, tx, 262 + i * 40, 31, 420, -0.01, fill=MUTED)
    a(el)
a('</g>')
a('</g>')
a(f'<rect x="0.5" y="0.5" width="{W - 1}" height="{H - 1}" rx="27.5" fill="none" stroke="#E7E3F8"/>')
a('</svg>')
open(os.path.join(os.path.dirname(__file__), "banner.svg"), "w").write("\n".join(out).replace("__GLYPHS__", G.defs_svg()))
print("ok")
