// Regenerates src/assets/*.ts from the binary files in brand/. The Worker ships as one bundled file, so
// the report page's preview image and font are inlined as base64 strings instead of loaded at runtime.
//
//   npm run assets          rewrite the files
//   npm run assets -- --check   fail if a file is out of date (used in CI)
import { readFileSync, writeFileSync } from 'node:fs'

const ASSETS = [
  {
    out: 'src/assets/og.ts',
    from: 'brand/og.png',
    name: 'OG_PNG_BASE64',
    header: [
      '// The link preview image for report pages (1200x630), made from brand/og.html (rendered to brand/og.png).',
      '// Inline so the Worker stays one file.',
    ],
  },
  {
    out: 'src/assets/font.ts',
    from: 'brand/fonts/allo-latin.woff2',
    name: 'ALLO_WOFF2_BASE64',
    header: [
      '// Allo (variable weight and optical size, Latin subset) by Josh Puckett, SIL Open Font License 1.1:',
      '// https://allo.joshpuckett.me. Served at /fonts/allo.woff2 for the report pages. License: brand/fonts/OFL.txt.',
    ],
  },
]

const check = process.argv.includes('--check')
let stale = 0
for (const a of ASSETS) {
  const source = `${a.header.join('\n')}\nexport const ${a.name} =\n  '${readFileSync(a.from).toString('base64')}'\n`
  const current = readFileSync(a.out, 'utf8')
  if (current === source) continue
  if (check) {
    console.error(`${a.out} is out of date with ${a.from}. Run npm run assets.`)
    stale++
  } else {
    writeFileSync(a.out, source)
    console.log(`wrote ${a.out}`)
  }
}
process.exit(stale ? 1 : 0)
