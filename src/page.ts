import type { ReportData } from './report'
import { summaryLines } from './report'
import { PRIORITY_LABEL } from './synthesize'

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
@font-face{font-family:Allo;src:url(/fonts/allo.woff2) format("woff2");font-weight:100 900;font-display:swap}
:root{color-scheme:light;--bg:#FFFFFF;--soft:#FAFAFA;--ink:#171717;--muted:#6B6B6B;--faint:#8F8F8F;--line:#EAEAEA;--track:#F2F2F2;--accent:#7B6CE0;--accent-ink:#5B4BC4;--rival:#C9C9C9;--pos:#257de0;--neg:#f47230}
*{box-sizing:border-box}
html{background:var(--bg)}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Allo,-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;font-feature-settings:"kern"}
main{max-width:680px;margin:0 auto;padding:40px 24px 80px}
header{display:flex;align-items:center;gap:10px;padding-bottom:28px;border-bottom:1px solid var(--line)}
.flower{width:28px;height:28px;flex:none}
.mark{font-weight:600;font-size:17px;letter-spacing:-.01em}
.top{padding:44px 0 8px}
h1{font-size:40px;line-height:1.08;margin:0 0 12px;letter-spacing:-.035em;font-weight:650}
.sub{color:var(--muted);margin:0;font-size:15px}
details{margin-top:56px}
summary{list-style:none;cursor:pointer;position:relative;padding-right:32px;-webkit-tap-highlight-color:transparent}
summary::-webkit-details-marker{display:none}
summary::after{content:"";position:absolute;right:6px;top:8px;width:8px;height:8px;border-right:1.5px solid var(--faint);border-bottom:1.5px solid var(--faint);transform:rotate(45deg);transition:transform .2s}
details:not([open]) summary::after{transform:rotate(-45deg);top:9px}
details:not([open]) summary .lede{margin-bottom:0}
summary:hover h2{color:var(--accent-ink)}
summary:focus-visible{outline:2px solid var(--accent);outline-offset:4px;border-radius:6px}
h2{font-size:20px;line-height:1.3;letter-spacing:-.02em;margin:0 0 6px;font-weight:600}
.lede{color:var(--muted);font-size:15px;margin:0 0 20px}
.stats{display:grid;grid-template-columns:repeat(2,1fr);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-top:36px}
@media (min-width:600px){.stats{grid-template-columns:repeat(4,1fr)}}
.stat{padding:20px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);margin:0 -1px -1px 0}
.stat b{display:block;font-size:30px;line-height:1.1;letter-spacing:-.03em;font-weight:600;font-variant-numeric:tabular-nums}
.stat span{display:block;color:var(--muted);font-size:13px;margin-top:6px;line-height:1.4}
.card{border:1px solid var(--line);border-radius:12px;padding:24px;background:var(--bg)}
.card+.card{margin-top:12px}
.card h3{margin:0 0 18px;padding-bottom:16px;border-bottom:1px solid var(--line);font-size:17px;line-height:1.4;font-weight:600;letter-spacing:-.01em}
.card h3+.row{margin-top:0}
.row{display:grid;grid-template-columns:120px 1fr;gap:12px;margin-top:14px;font-size:15px}
.row .l{color:var(--faint)}
@media (max-width:480px){.row{grid-template-columns:1fr;gap:2px}}
.src{font-size:14px;margin-top:16px;padding-top:14px;border-top:1px solid var(--line);color:var(--faint)}
a{color:var(--accent-ink);text-decoration:none;word-break:break-word}
a:hover{text-decoration:underline;text-underline-offset:3px}
ol.play{margin:0;padding-left:22px}ol.play li{margin:0 0 16px;padding-left:4px}ol.play li:last-child{margin:0}
ol.play .do{display:block;font-weight:500}ol.play .why{display:block;color:var(--muted);font-size:14px;margin-top:2px}
.bottom{margin-top:36px;padding:22px 24px;border-radius:12px;background:#F6F4FE;border:1px solid #E6E1FB}
.bottom p{margin:0;font-size:17px;line-height:1.55;letter-spacing:-.005em}
.pill{display:inline-block;font-size:12px;font-weight:500;padding:3px 10px;border-radius:999px;margin-bottom:12px;border:1px solid var(--line);color:var(--muted)}
.pill.act{background:#F6F4FE;border-color:#E6E1FB;color:var(--accent-ink)}
.legend{display:flex;gap:18px;font-size:13px;color:var(--muted);margin-top:18px}
.sw{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:6px;vertical-align:1px}
.legend .max{margin-left:auto;color:var(--faint)}
.chart{display:flex;margin-top:52px;position:relative}
.col{flex:1;position:relative;display:flex;flex-direction:column;align-items:center;cursor:pointer;outline:none;-webkit-tap-highlight-color:transparent}
.col .up,.col .down{display:flex;justify-content:center;width:100%;height:72px}
.col .up{align-items:flex-end}.col .down{align-items:flex-start;border-top:1px solid var(--line)}
.col i{display:block;width:min(22px,58%);border-radius:3px;transition:opacity .15s}
.col .up i{margin-bottom:1px}.col .down i{margin-top:1px}
.bp{background:var(--pos)}.bn{background:var(--neg)}
.col .x{height:22px;padding-top:8px;font-size:12px;color:var(--faint);white-space:nowrap}
.chart:hover .col:not(:hover) i,.chart:focus-within .col:not(:focus) i{opacity:.3}
.col .tip{position:absolute;top:-10px;left:50%;transform:translate(-50%,-100%);background:var(--ink);color:#fff;font-size:12px;line-height:1.4;padding:7px 10px;border-radius:8px;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .15s;z-index:2}
.col .tip b{display:block;font-weight:600}
.col .tip.l{left:0;transform:translateY(-100%)}.col .tip.r{left:auto;right:0;transform:translateY(-100%)}
.col:hover .tip,.col:focus .tip{opacity:1}
.col:focus-visible .x{color:var(--ink)}
.bars{display:grid;gap:12px}
.bar{display:grid;grid-template-columns:minmax(90px,38%) 1fr 2.5ch;gap:14px;align-items:center;font-size:15px}
.bar .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.bar .t,.bar .f{display:block}.bar .t{background:var(--track);border-radius:4px;height:8px;overflow:hidden}
.bar .f{height:100%;border-radius:4px;background:var(--rival)}
.bar.you .f{background:var(--accent)}.bar.you .name{color:var(--ink);font-weight:600}
.bar .v{font-variant-numeric:tabular-nums;text-align:right}
.note{color:var(--faint);font-size:13px;margin:18px 0 0;line-height:1.5}
table{width:100%;border-collapse:collapse;font-size:14px;margin-top:24px}
td,th{text-align:left;padding:12px 8px 12px 0;border-top:1px solid var(--line);vertical-align:top}
th{font-size:13px;color:var(--faint);font-weight:500;border-top:0;padding-top:0}
td:first-child{white-space:nowrap;padding-right:14px}td a{word-break:normal}
ul.receipts{list-style:none;padding:0;margin:0}ul.receipts li{padding:14px 0;border-top:1px solid var(--line);font-size:15px}ul.receipts li:first-child{border-top:0;padding-top:0}ul.receipts li:last-child{padding-bottom:0}
ul.receipts small{color:var(--faint);display:block;font-size:13px;margin-top:2px}
footer{margin-top:72px;padding-top:24px;border-top:1px solid var(--line);color:var(--faint);font-size:13px;display:flex;gap:10px;align-items:center}
footer .flower{width:18px;height:18px}
`

/**
 * Diverging daily bars: positive above the line, negative below. Plain HTML, no script: each day is focusable,
 * so a tap (or hover, or keyboard focus) shows that day's numbers and dims the other days.
 */
function sentimentChart(d: ReportData) {
  const n = d.daily.length
  const max = Math.max(1, ...d.daily.map(x => Math.max(x.positive, x.negative)))
  const every = Math.ceil(n / 4)
  const cols = d.daily
    .map((x, i) => {
      const label = `${day(x.day)}: ${x.positive} positive, ${x.negative} negative, ${x.neutral} neutral`
      const side = i < n / 4 ? ' l' : i >= n - n / 4 ? ' r' : ''
      return (
        `<div class="col" tabindex="0" aria-label="${esc(label)}">` +
        `<span class="up">${x.positive ? `<i class="bp" style="height:${((x.positive / max) * 100).toFixed(1)}%"></i>` : ''}</span>` +
        `<span class="down">${x.negative ? `<i class="bn" style="height:${((x.negative / max) * 100).toFixed(1)}%"></i>` : ''}</span>` +
        `<span class="tip${side}"><b>${esc(day(x.day))}</b>${x.positive} positive · ${x.negative} negative · ${x.neutral} neutral</span>` +
        `<span class="x">${i % every === 0 || i === n - 1 ? esc(day(x.day)) : ''}</span></div>`
      )
    })
    .join('')
  return `<div class="chart" role="group" aria-label="Positive and negative mentions per day">${cols}</div>
<div class="legend"><span><i class="sw" style="background:var(--pos)"></i>Positive</span><span><i class="sw" style="background:var(--neg)"></i>Negative</span><span class="max">Tallest bar: ${max}</span></div>
<p class="note">${d.sentiment.positive} positive, ${d.sentiment.negative} negative, ${d.sentiment.neutral} neutral or mixed, out of ${d.total} mentions about you. Tap a day for its numbers.</p>`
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
          f => `<div class="card">${f.priority ? `<span class="pill ${f.priority}">${esc(PRIORITY_LABEL[f.priority])}</span>` : ''}<h3>${esc(f.what)}</h3>${f.why ? `<div class="row"><span class="l">Why it matters</span><span>${esc(f.why)}</span></div>` : ''}${
            f.todo ? `<div class="row"><span class="l">Do next</span><span>${esc(f.todo)}</span></div>` : ''
          }${f.link ? `<div class="src">Source · ${link(f.link, f.link.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60))}</div>` : ''}</div>`,
        )
        .join('')
    : `<div class="card"><h3>nothing needs a move right now</h3><p>no shift big enough to act on in this window. keep shipping, Scoop keeps watching.</p></div>`
  const moves = d.play?.length ? d.play : d.findings.filter(f => f.todo).map(f => ({ do: f.todo, why: '', link: f.link }))
  const ai = d.ai
    ? `<details open><summary><h2>What AI answer engines say</h2><p class="lede">We asked ${esc(d.ai.engines.join(', '))} your buyers' questions. You were named in ${d.ai.named} of ${d.ai.answers} answers, and first in ${d.ai.first}.</p></summary>
<div class="card">${bars(d.ai.names, 'answers')}
<table><tr><th>Engine</th><th>Question</th><th>Named, in order</th></tr>${d.ai.rows
        .map(r => `<tr><td>${link(r.url, r.engine)}</td><td>${esc(r.question)}</td><td>${esc(r.named.join(', ') || 'None of you')}</td></tr>`)
        .join('')}</table></div></details>`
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
<meta name="theme-color" content="#FFFFFF">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/fonts/allo.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style></head>
<body><main>
<header>${FLOWER}<div class="mark">Scoop</div></header>
<div class="top"><h1>${esc(d.brand)}, the read</h1>
<p class="sub">Last ${d.days} days, as of ${esc(day(d.at))}${d.url ? ` · ${link(/^https?:/.test(d.url) ? d.url : `https://${d.url}`, d.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}` : ''}</p></div>
<div class="stats">${tiles.map(([b, s]) => `<div class="stat"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('')}</div>
${d.bottomLine ? `<div class="bottom"><p>${esc(d.bottomLine)}</p></div>` : ''}
<details open><summary><h2>What happened</h2><p class="lede">${d.findings.some(f => f.priority) ? 'Most urgent first. ' : ''}Why each one matters to your buyer, and what to do next.</p></summary>
${findings}</details>
${moves.length ? `<details open><summary><h2>The play this week</h2><p class="lede">${d.play?.length ? 'In order of priority.' : 'One move for each finding above.'}</p></summary><div class="card"><ol class="play">${moves.map(m => `<li><span class="do">${esc(m.do)}</span>${m.why ? `<span class="why">${esc(m.why)}</span>` : ''}${m.link ? `<span class="why">${link(m.link, 'Source')}</span>` : ''}</li>`).join('')}</ol></div></details>` : ''}
<details open><summary><h2>Sentiment by day</h2><p class="lede">Positive mentions above the line, negative below.</p></summary>
<div class="card">${d.total ? sentimentChart(d) : '<p style="margin:0">No mentions about you in this window yet, so there is no chart.</p>'}</div></details>
<details open><summary><h2>Share of mentions</h2><p class="lede">You against the rivals you named, last ${d.days} days. General category talk is left out.</p></summary>
<div class="card">${rivals.length ? bars(d.voice, 'mentions') : '<p style="margin:0">No competitors named yet. Tell Scoop who you lose deals to.</p>'}</div></details>
${ai}
${d.themes.length ? `<details open><summary><h2>What people talk about</h2>${d.voices.length ? `<p class="lede">Mostly ${esc(d.voices.map(v => `${v.name} (${v.n})`).join(', '))}.</p>` : ''}</summary><div class="card">${bars(d.themes, 'mentions')}</div></details>` : ''}
${d.sources.length ? `<details open><summary><h2>Receipts</h2><p class="lede">Every claim above comes from these.</p></summary><div class="card"><ul class="receipts">${d.sources.map(s => `<li>${link(s.url, s.title || s.url)}<small>${esc(s.host)}${s.sentiment ? ` · ${esc(s.sentiment)}` : ''}</small></li>`).join('')}</ul></div></details>` : ''}
<footer>${FLOWER}<span>Made by Scoop. Counts come from the sources linked above${d.models?.decide ? `; findings ranked by the ${esc(d.models.decide)} decision model` : ''}${d.models?.write ? `; summary and play written by ${esc(d.models.write)}` : ''}. A snapshot that doesn't change after it's sent. Reply in iMessage to dig in.</span></footer>
</main></body></html>`
}

export function notFoundPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Scoop</title><style>${CSS}</style></head><body><main><header>${FLOWER}<div class="mark">Scoop</div></header><div class="top"><h1>This read is gone</h1><p class="sub" style="margin-top:12px">The link is wrong, or the report was deleted when its chat started over. Text Scoop "report" for a fresh one.</p></div></main></body></html>`
}

/** Headers for every page: no referrer leaks, nothing loads from elsewhere, not indexed, not framed. */
export const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, max-age=300',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}
