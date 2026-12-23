// What the shop builds, as opposed to how it looks installed. Openings marked "cut in the field" come off
// their box (the shop makes it plain); what sat in them ships loose: a box set in the hole becomes its own
// piece, and a collar becomes a short loose piece unless the installer brings a stock takeoff.
import type { Lang } from './i18n'
import type { Box, Design, Opening, Piece, Straight } from './types'

export interface FieldCut {
  /** The box the hole is cut in, as designed (with the hole). */
  box: Box
  opening: Opening
  /** Pieces that sat in the hole and now ship loose (a box set in it). */
  loose: string[]
  /** The loose collar the shop makes, if any. */
  collar?: string
  /** The installer brings a stock takeoff for it. */
  stock: boolean
}

export function forShop(d: Design, lang: Lang = 'en'): { design: Design; cuts: FieldCut[] } {
  const pieces: Piece[] = d.pieces.map((p) => ({ ...p }))
  const extra: Piece[] = []
  const cuts: FieldCut[] = []
  for (const p of d.pieces) {
    if (p.kind !== 'box') continue
    const holes = p.openings.filter((o) => o.field && !o.full)
    if (!holes.length) continue
    const i = pieces.findIndex((x) => x.id === p.id)
    pieces[i] = { ...p, openings: p.openings.filter((o) => !holes.includes(o)) }
    for (const o of holes) {
      const loose: string[] = []
      pieces.forEach((x, k) => {
        if (x.parentId === p.id && x.parentPort === o.id) {
          pieces[k] = { ...x, parentId: null, parentPort: 'out', pos: [0, 0, 0], orient: 'forward' }
          loose.push(x.id)
        }
      })
      let collar: string | undefined
      const stock = !loose.length && o.collar > 0 && !!o.stockCollar
      if (!loose.length && o.collar > 0 && !o.stockCollar) {
        const c: Straight = {
          id: `${o.id}-collar`,
          kind: 'straight',
          profile: o.profile,
          length: o.collar,
          parentId: null,
          parentPort: 'out',
          roll: 0,
          orient: 'forward',
          pos: [0, 0, 0],
          gauge: p.gauge,
          qty: p.qty,
          name: lang === 'es' ? 'Cuello' : 'Collar',
          notes: '',
        }
        extra.push(c)
        collar = c.id
      }
      cuts.push({ box: p, opening: o, loose, collar, stock })
    }
  }
  return { design: { ...d, pieces: [...pieces, ...extra] }, cuts }
}
