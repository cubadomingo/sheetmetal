// The shop and field sheets on the server: the same React sheet the app prints, rendered to static HTML,
// and each drawing on it pulled out as its own SVG. No browser needed: the field sheet's 3D picture, which the
// app takes from its WebGL view, is painted here instead (raster.ts).
import { renderToStaticMarkup } from 'react-dom/server'
import { ShopSheet } from '../src/components/ShopSheet'
import { place } from '../src/lib/assembly'
import { isoRender } from '../src/lib/drawing'
import { renderPng } from './raster'
import type { Lang } from '../src/lib/i18n'
import type { Design, Settings } from '../src/lib/types'
import appCss from '../src/index.css?raw'

export type SheetKind = 'shop' | 'field'

export interface SheetOptions {
  lang?: Lang
  company?: string
  phone?: string
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

/** The sheet's body, as the app draws it. */
export function sheetMarkup(design: Design, kind: SheetKind, o: SheetOptions = {}): string {
  const settings: Settings = { company: o.company ?? '', phone: o.phone ?? '', lang: o.lang ?? 'en' }
  const placed = place(design)
  const snapshot = kind === 'field' && placed.size ? renderPng(isoRender([...placed.values()])) : null
  return renderToStaticMarkup(
    <ShopSheet kind={kind} design={design} placed={placed} settings={settings} snapshot={snapshot} snapshotMarks={false} onSettings={() => {}} onBack={() => {}} />,
  )
}

/** A whole page that opens in any browser and prints to PDF like the app's. */
export function sheetHtml(design: Design, kind: SheetKind, o: SheetOptions = {}): string {
  const lang = o.lang ?? 'en'
  const what = kind === 'shop' ? (lang === 'es' ? 'Hoja para el taller' : 'Shop takeoff') : lang === 'es' ? 'Hoja de obra' : 'Field sheet'
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(design.name)} - ${what}</title>
<style>
${appCss}
html, body, #root { height: auto !important; overflow: auto !important; }
.no-print { display: none !important; }
</style>
</head>
<body>${sheetMarkup(design, kind, o)}</body>
</html>`
}

export interface Drawing {
  /** The piece mark it belongs to (0 = not on a piece card). */
  mark: number
  /** What it shows, from its caption. */
  caption: string
  /** A file name: piece-1-01-isometric */
  name: string
  svg: string
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
const slug = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '') || 'drawing'

/** Every drawing on the sheet, each as a standalone SVG, in the order the sheet shows them. */
export function drawings(design: Design, kind: SheetKind = 'shop', o: SheetOptions = {}): Drawing[] {
  const html = sheetMarkup(design, kind, o)
  const out: Drawing[] = []
  // each piece is one card; its mark is the big number in its header
  const cards = html.split(/<article class="card[^"]*">/).slice(1)
  for (const card of cards) {
    const mark = Number(/<span class="mark big">(\d+)<\/span>/.exec(card)?.[1] ?? 0)
    const figs = card.split(/<figure[^>]*>/).slice(1)
    let n = 0
    for (const fig of figs) {
      const caption = text(/<figcaption>([\s\S]*?)<\/figcaption>/.exec(fig)?.[1] ?? '')
      for (const m of fig.matchAll(/<svg[\s\S]*?<\/svg>/g)) {
        n++
        const svg = m[0].startsWith('<svg xmlns') ? m[0] : m[0].replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
        const label = caption || 'drawing'
        out.push({ mark, caption: label, name: `piece-${mark}-${String(n).padStart(2, '0')}-${slug(label)}`, svg })
      }
    }
  }
  return out
}

/** The sheet as plain text (cut list, specs, notes): what Claude reads instead of the page. */
export function sheetText(design: Design, kind: SheetKind = 'shop', o: SheetOptions = {}): string {
  const html = sheetMarkup(design, kind, o)
    // the app's toolbar (back, company, language, print) isn't part of the sheet
    .replace(/<div class="shop-bar no-print">[\s\S]*?(?=<div class="sheet[ "])/, '')
    // drop the drawings' own labels: they're numbers floating in a picture
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<\/(tr|p|h1|h2|h3|li|figcaption|header|article|section|small)>/g, '$&\n')
    .replace(/<\/t[dh]>/g, ' | ')
  return html
    .split('\n')
    .map((l) => text(l).replace(/\s*\|\s*$/, ''))
    .filter(Boolean)
    .join('\n')
}
