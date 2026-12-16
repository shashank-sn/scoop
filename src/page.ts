import type { ReportData } from './report'
import { summaryLines } from './report'

// The report page at /r/<id>: one mobile-first page, no scripts, no web fonts, no trackers, nothing loaded
// from anywhere else. Charts are inline SVG and plain HTML bars drawn on the server. Every finding and
// example links to its source. Scoop's own look: lilac paper, the purple flower, ink text.

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\/[^\s"'<>]+$/i.test(u) ? u : null)
const link = (u: string | null | undefined, text: string) => {
  const href = safeUrl(u)
  return href ? `<a href="${esc(href)}" rel="noopener noreferrer nofollow" target="_blank">${esc(text)}</a>` : esc(text)
}
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0)
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** The Scoop flower, from brand/flower.svg. */
export const FLOWER = `<svg class="flower" viewBox="80 110 550 570" aria-hidden="true"><path fill="#7B6CE0" d="M230 128C268 112 318 190 341 268C350 200 377 126 410 122C446 119 455 182 448 244C446 264 444 280 441 295C480 254 528 226 570 229C605 232 618 266 598 302C576 344 535 386 498 410C545 423 614 480 619 522C624 562 579 571 515 550C540 582 553 624 545 650C532 688 479 678 444 640C427 621 412 600 402 581C390 625 367 668 335 668C304 668 296 620 298 563C266 596 210 620 170 612C128 603 122 570 143 535C155 515 171 499 186 489C138 487 90 456 87 409C84 357 142 325 229 343C202 287 190 220 197 180C202 151 213 134 230 128Z"/><g transform="translate(298 411) rotate(-22)"><ellipse rx="31" ry="45" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="38" fill="#0B0713"/></g><circle cx="307" cy="387" r="7.5" fill="#fff"/><g transform="translate(418 391) rotate(-20)"><ellipse rx="31" ry="46" fill="#fff"/><ellipse cx="4" cy="-2" rx="26" ry="39" fill="#0B0713"/></g><circle cx="427" cy="366" r="8" fill="#fff"/><path d="M356 450C359 465 377 467 380 449" fill="none" stroke="#0B0713" stroke-width="7" stroke-linecap="round"/></svg>`

const CSS = `
:root{color-scheme:light;--bg:#FDFCFF;--card:#FFFFFF;--ink:#0B0713;--muted:#5E5870;--line:#E9E5FB;--track:#F3F0FC;--brand:#7B6CE0;--rival:#A9A3BD;--pos:#257de0;--neg:#f47230}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0F0C16;--card:#17131F;--ink:#F1EEF9;--muted:#A39DB5;--line:#2A2438;--track:#221D2E;--brand:#9C8FF0;--rival:#5F5872;--pos:#338ced;--neg:#e76624}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:640px;margin:0 auto;padding:20px 16px 48px}
header{display:flex;align-items:center;gap:10px;margin-bottom:18px}
.flower{width:34px;height:34px;flex:none}
.mark{font-weight:700;letter-spacing:-.01em}
.mark small{display:block;font-weight:400;color:var(--muted);font-size:13px}
h1{font-size:28px;line-height:1.15;margin:0 0 6px;letter-spacing:-.02em}
.sub{color:var(--muted);margin:0 0 20px;font-size:14px}
h2{font-size:13px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:28px 0 10px;font-weight:600}
.tiles{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
@media (min-width:560px){.tiles{grid-template-columns:repeat(4,1fr)}}
.tile,.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px}
.tile b{display:block;font-size:26px;line-height:1.1;letter-spacing:-.02em}
.tile span{color:var(--muted);font-size:13px}
.card{margin-bottom:10px}
.card h3{margin:0 0 8px;font-size:17px;line-height:1.3}
.card p{margin:6px 0 0}
.k{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);display:block}
.src{font-size:14px;margin-top:8px}
a{color:var(--brand);text-decoration:none;word-break:break-word}
a:hover{text-decoration:underline}
ol.play{margin:0;padding-left:20px}ol.play li{margin:6px 0}
.legend{display:flex;gap:14px;font-size:13px;color:var(--muted);margin-bottom:6px}
.sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
svg.chart{width:100%;height:auto;display:block}
svg.chart text{fill:var(--muted);font-size:11px}
.pos{fill:var(--pos)}.neg{fill:var(--neg)}.axis{stroke:var(--line);stroke-width:1}
.bars{display:grid;gap:8px}
.bar{display:grid;grid-template-columns:minmax(80px,42%) 1fr auto;gap:10px;align-items:center;font-size:14px}
.bar .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bar .t,.bar .f{display:block}.bar .t{background:var(--track);border-radius:4px;height:12px;overflow:hidden}
.bar .f{height:100%;border-radius:4px;background:var(--rival)}
.bar.you .f{background:var(--brand)}.bar.you .name{font-weight:700}
.bar .v{font-variant-numeric:tabular-nums;color:var(--muted);min-width:2ch;text-align:right}
.note{color:var(--muted);font-size:13px;margin:8px 0 0}
table{width:100%;border-collapse:collapse;font-size:14px}
td,th{text-align:left;padding:8px 6px;border-top:1px solid var(--line);vertical-align:top}
th{font-size:12px;color:var(--muted);font-weight:600;border-top:0}
ul.receipts{list-style:none;padding:0;margin:0}ul.receipts li{padding:8px 0;border-top:1px solid var(--line);font-size:14px}
ul.receipts small{color:var(--muted);display:block}
footer{margin-top:32px;color:var(--muted);font-size:13px}
`

/** Diverging daily bars: positive mentions above the line, negative below. Neutral is in the table under it. */
function sentimentChart(d: ReportData) {
  const W = 340
  const H = 170
  const top = 10
  const bottom = 24
  const mid = top + (H - top - bottom) / 2
  const half = (H - top - bottom) / 2 - 2
  const n = d.daily.length
  const max = Math.max(1, ...d.daily.map(x => Math.max(x.positive, x.negative)))
  const slot = W / n
  const bw = Math.max(3, Math.min(22, slot * 0.6))
  const every = Math.ceil(n / 4)
  const bars = d.daily
    .map((x, i) => {
      const cx = slot * i + slot / 2
      const label = `${day(x.day)}: ${x.positive} positive, ${x.negative} negative, ${x.neutral} neutral`
      const ph = (x.positive / max) * half
      const nh = (x.negative / max) * half
      return (
        `<g><title>${esc(label)}</title><rect x="${cx - slot / 2}" y="${top}" width="${slot}" height="${H - top - bottom}" fill="transparent"/>` +
        (ph ? `<rect class="pos" x="${(cx - bw / 2).toFixed(1)}" y="${(mid - ph - 1).toFixed(1)}" width="${bw.toFixed(1)}" height="${ph.toFixed(1)}" rx="3"/>` : '') +
        (nh ? `<rect class="neg" x="${(cx - bw / 2).toFixed(1)}" y="${(mid + 1).toFixed(1)}" width="${bw.toFixed(1)}" height="${nh.toFixed(1)}" rx="3"/>` : '') +
        (i % every === 0 || i === n - 1 ? `<text x="${cx}" y="${H - 6}" text-anchor="middle">${esc(day(x.day))}</text>` : '') +
        '</g>'
      )
    })
    .join('')
  return `<div class="legend"><span><i class="sw" style="background:var(--pos)"></i>positive (up)</span><span><i class="sw" style="background:var(--neg)"></i>negative (down)</span></div>
<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Positive and negative mentions per day"><line class="axis" x1="0" x2="${W}" y1="${mid}" y2="${mid}"/>${bars}<text x="2" y="${top + 10}" text-anchor="start">${max}</text></svg>
<p class="note">${d.sentiment.positive} positive, ${d.sentiment.negative} negative, ${d.sentiment.neutral} neutral or mixed, out of ${d.total} mentions about you. Hover or tap a day for its numbers.</p>`
}

/** Horizontal bars with the value written at the end. Their own brand is purple, everyone else gray. */
function bars(rows: { name: string; n: number; you?: boolean }[], unit: string) {
  const max = Math.max(1, ...rows.map(r => r.n))
  return `<div class="bars">${rows
    .map(
      r =>
        `<div class="bar${r.you ? ' you' : ''}" title="${esc(`${r.name}: ${r.n} ${unit}`)}"><span class="name">${esc(r.name)}${r.you ? ' (you)' : ''}</span><span class="t"><span class="f" style="width:${Math.max(r.n ? 2 : 0, (r.n / max) * 100).toFixed(1)}%"></span></span><span class="v">${r.n}</span></div>`,
    )
    .join('')}</div>`
}

function ogTitle(d: ReportData) {
  return `${d.brand}: the read, last ${d.days} days`
}

export function renderReport(d: ReportData, pageUrl: string, origin: string) {
  const voiceTotal = d.voice.reduce((s, v) => s + v.n, 0)
  const you = d.voice.find(v => v.you)
  const rivals = d.voice.filter(v => !v.you)
  const description = summaryLines(d)[1]!.replace(/\. charts.*$/, '.')
  const tiles = [
    [String(d.total), 'mentions about you'],
    [d.total ? `${pct(d.sentiment.positive, d.total)}%` : '–', 'positive'],
    [rivals.length && voiceTotal ? `${pct(you?.n ?? 0, voiceTotal)}%` : '–', rivals.length ? 'share of voice vs rivals' : 'share of voice (no rivals named)'],
    [d.ai ? `${d.ai.named}/${d.ai.answers}` : '–', d.ai ? 'AI answers name you' : 'AI answers not checked yet'],
  ]
  const findings = d.findings.length
    ? d.findings
        .map(
          f => `<div class="card"><h3>${esc(f.what)}</h3>${f.why ? `<p><span class="k">why it matters to your buyer</span>${esc(f.why)}</p>` : ''}${
            f.todo ? `<p><span class="k">do next</span>${esc(f.todo)}</p>` : ''
          }${f.link ? `<p class="src">source: ${link(f.link, f.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60))}</p>` : ''}</div>`,
        )
        .join('')
    : `<div class="card"><h3>nothing needs a move right now</h3><p>no shift big enough to act on in this window. keep shipping, Scoop keeps watching.</p></div>`
  const moves = d.findings.map(f => f.todo).filter(Boolean)
  const ai = d.ai
    ? `<h2>What the AI answer engines say</h2>
<div class="card"><p style="margin:0 0 10px">Asked ${esc(d.ai.engines.join(', '))} your buyers' questions: you were named in <b>${d.ai.named} of ${d.ai.answers}</b> answers, first in <b>${d.ai.first}</b>.</p>${bars(d.ai.names, 'answers')}
<table style="margin-top:12px"><tr><th>engine</th><th>question</th><th>named, in order</th></tr>${d.ai.rows
        .map(r => `<tr><td>${link(r.url, r.engine)}</td><td>${esc(r.question)}</td><td>${esc(r.named.join(', ') || 'none of you')}</td></tr>`)
        .join('')}</table></div>`
    : ''
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(ogTitle(d))}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="noindex,nofollow">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Scoop">
<meta property="og:title" content="${esc(ogTitle(d))}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(pageUrl)}">
<meta property="og:image" content="${esc(origin)}/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Scoop, the read">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#7B6CE0">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${CSS}</style></head>
<body><main>
<header>${FLOWER}<div class="mark">Scoop<small>market intel, from your texts</small></div></header>
<h1>${esc(d.brand)}, the read</h1>
<p class="sub">Last ${d.days} days, as of ${esc(day(d.at))}${d.url ? ` · ${link(/^https?:/.test(d.url) ? d.url : `https://${d.url}`, d.url.replace(/^https?:\/\//, ''))}` : ''}</p>
<div class="tiles">${tiles.map(([b, s]) => `<div class="tile"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('')}</div>
<h2>What happened, why it matters, what to do</h2>
${findings}
${moves.length ? `<h2>The play this week</h2><div class="card"><ol class="play">${moves.map(m => `<li>${esc(m)}</li>`).join('')}</ol></div>` : ''}
<h2>Sentiment by day</h2>
<div class="card">${d.total ? sentimentChart(d) : '<p style="margin:0">No mentions about you in this window yet, so no chart.</p>'}</div>
<h2>Share of mentions vs competitors</h2>
<div class="card">${rivals.length ? bars(d.voice, 'mentions') : '<p style="margin:0">No competitors named yet. Tell Scoop who you lose deals to.</p>'}<p class="note">Mentions in the last ${d.days} days that are about you or a rival you named. General category talk is left out.</p></div>
${ai}
${d.themes.length ? `<h2>What people talk about</h2><div class="card">${bars(d.themes, 'mentions')}${d.voices.length ? `<p class="note">Mostly ${esc(d.voices.map(v => `${v.name} (${v.n})`).join(', '))}.</p>` : ''}</div>` : ''}
${d.sources.length ? `<h2>Receipts</h2><div class="card"><ul class="receipts">${d.sources.map(s => `<li>${link(s.url, s.title || s.url)}<small>${esc(s.host)}${s.sentiment ? ` · ${esc(s.sentiment)}` : ''}</small></li>`).join('')}</ul></div>` : ''}
<footer>Made by Scoop from public posts, news and AI answers, linked above. A snapshot: it doesn't change after it is sent. Reply in iMessage to dig into any of it.</footer>
</main></body></html>`
}

export function notFoundPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Scoop</title><style>${CSS}</style></head><body><main><header>${FLOWER}<div class="mark">Scoop</div></header><h1>This read is gone</h1><p class="sub">The link is wrong, or the report was deleted when its chat started over. Text Scoop "report" for a fresh one.</p></main></body></html>`
}

/** Headers for every page: no referrer leaks, nothing loads from elsewhere, not indexed, not framed. */
export const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, max-age=300',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}
