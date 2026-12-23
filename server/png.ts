// SVG drawings to PNG pictures (what an AI can look at), with resvg in WebAssembly and Noto Sans for the
// labels, so it renders the same everywhere, with no browser and no system fonts.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initWasm, Resvg } from '@resvg/resvg-wasm'

/** A file shipped next to the deployed bundle (assets/), or in the repo when running from source. */
function asset(name: string, repoPath: string): Buffer {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const p of [join(here, 'assets', name), join(process.cwd(), repoPath)]) if (existsSync(p)) return readFileSync(p)
  throw new Error(`Missing ${name}`)
}

let ready: Promise<Uint8Array[]> | null = null
function init(): Promise<Uint8Array[]> {
  ready ??= initWasm(asset('resvg.wasm', 'node_modules/@resvg/resvg-wasm/index_bg.wasm')).then(() => [
    new Uint8Array(asset('NotoSans-Regular.ttf', 'server/fonts/NotoSans-Regular.ttf')),
    new Uint8Array(asset('NotoSans-Bold.ttf', 'server/fonts/NotoSans-Bold.ttf')),
    // arrows and other symbols Noto Sans doesn't have
    new Uint8Array(asset('DejaVuSans.ttf', 'server/fonts/DejaVuSans.ttf')),
  ])
  return ready
}

/** A drawing as a PNG on white, twice its drawn size (sharp enough to read every label), at most 2000 px wide. */
export async function svgToPng(svg: string): Promise<Uint8Array> {
  const fontBuffers = await init()
  const w = Number(/<svg[^>]*\swidth="([\d.]+)"/.exec(svg)?.[1] ?? 700)
  const r = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: Math.min(2, 2000 / Math.max(1, w)) },
    background: 'white',
    font: { fontBuffers, defaultFontFamily: 'Noto Sans', sansSerifFamily: 'Noto Sans' },
  })
  const png = r.render().asPng()
  r.free()
  return png
}
