// Everything for one design in one zip: both sheets (open in any browser, print to PDF), every drawing as
// SVG and PNG, the cut list as CSV and the design file itself.
import { strToU8, zipSync } from 'fflate'
import { forShop } from '../src/lib/fabricate'
import { place, shopPieces } from '../src/lib/assembly'
import { gaugeOf, sizeText, title } from '../src/lib/defaults'
import { safeName } from '../src/lib/storage'
import type { Design } from '../src/lib/types'
import { svgToPng } from './png'
import { drawings, sheetHtml, type SheetOptions } from './render'

/** One row per shop piece: mark, piece, size, gauge, qty. */
export function cutList(design: Design, lang: SheetOptions['lang'] = 'en') {
  const fab = place(forShop(design, lang).design)
  return shopPieces(fab).map(([pl]) => ({ mark: pl.mark, piece: title(pl.piece, lang), size: sizeText(pl.piece, lang), gauge: gaugeOf(pl.piece), qty: pl.piece.qty }))
}

const csv = (rows: (string | number)[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\n') + '\n'

export async function designPackage(design: Design, o: SheetOptions & { link?: string } = {}): Promise<{ name: string; zip: Uint8Array }> {
  const lang = o.lang ?? 'en'
  const base = safeName(design.name)
  const files: Record<string, Uint8Array> = {}
  files['shop-sheet.html'] = strToU8(sheetHtml(design, 'shop', o))
  files['field-sheet.html'] = strToU8(sheetHtml(design, 'field', o))
  files[`${base}.sheetmetal.json`] = strToU8(JSON.stringify(design, null, 2))
  const es = lang === 'es'
  files['cut-list.csv'] = strToU8(
    csv([es ? ['Marca', 'Pieza', 'Medida', 'Calibre', 'Cant.'] : ['Mark', 'Piece', 'Size', 'Gauge', 'Qty'], ...cutList(design, lang).map((r) => [r.mark, r.piece, r.size, r.gauge, r.qty])]),
  )
  for (const [kind, list] of [
    ['shop', drawings(design, 'shop', o)],
    ['field', drawings(design, 'field', o)],
  ] as const)
    for (const d of list) {
      files[`drawings/${kind}/${d.name}.svg`] = strToU8(d.svg)
      files[`drawings/${kind}/${d.name}.png`] = await svgToPng(d.svg)
    }
  files['README.txt'] = strToU8(
    [
      `${design.name}${design.job ? ` (${design.job})` : ''}`,
      '',
      'shop-sheet.html   What the shop builds. Open it in a browser and print, or save as PDF.',
      'field-sheet.html  What the installers do on site.',
      'cut-list.csv      One row per piece.',
      'drawings/         Every drawing on each sheet, as SVG (sharp at any size) and PNG.',
      `${base}.sheetmetal.json  The design file: open it in Sheet Metal Designer (Designs > Open file).`,
      ...(o.link ? ['', `Open it in the app: ${o.link}`] : []),
      '',
      'All sizes are inches, inside (air side) dimensions.',
      '',
    ].join('\n'),
  )
  return { name: `${base}.zip`, zip: zipSync(files, { level: 6 }) }
}
