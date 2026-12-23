import { describe, expect, it } from 'vitest'
import { newBox, opening, round } from '../defaults'
import { mountBox, place, shopPieces } from '../assembly'
import { forShop } from '../fabricate'
import type { Box, Design } from '../types'

const doc = (pieces: Design['pieces']): Design => ({ version: 1, id: 'x', name: 'x', job: '', updatedAt: '', pieces })

describe('cut in the field', () => {
  it('a field-cut collar comes off the box and ships loose; a stock takeoff ships nothing', () => {
    const hole = opening({ face: 'top', u: 0, v: 0, profile: round(10), collar: 3 })
    const b: Box = { ...newBox(30, 12, 20), openings: [{ ...hole, field: true }] }
    const { design, cuts } = forShop(doc([b]))
    expect((design.pieces[0] as Box).openings).toEqual([])
    expect(design.pieces).toHaveLength(2)
    expect(design.pieces[1]).toMatchObject({ kind: 'straight', length: 3, name: 'Collar' })
    expect(cuts[0]).toMatchObject({ collar: design.pieces[1].id, by: 'shop' })
    const stock = forShop(doc([{ ...b, openings: [{ ...hole, field: true, stockCollar: true }] }]), 'es')
    expect(stock.design.pieces).toHaveLength(1)
    expect(stock.cuts[0].by).toBe('stock')
    // the installer bends the box's own metal out: nothing ships
    const bent = forShop(doc([{ ...b, openings: [{ ...hole, field: true, fieldCollar: 'flange' }] }]))
    expect(bent.design.pieces).toHaveLength(1)
    expect(bent.cuts[0]).toMatchObject({ by: 'flange', collar: undefined })
  })

  it('a box set in a field-cut hole becomes its own shop piece, in the editor too', () => {
    const big = { ...newBox(84, 12, 24), pos: [0, 6, 0] as [number, number, number] }
    const { design, id } = mountBox(doc([big]), big.id, 'top')
    expect(shopPieces(place(design))).toHaveLength(1)
    const marked = { ...design, pieces: design.pieces.map((p) => (p.id === big.id ? { ...(p as Box), openings: (p as Box).openings.map((o) => ({ ...o, field: true })) } : p)) }
    const pl = place(marked)
    expect(pl.get(id)!.root).toBe(id)
    expect(pl.get(id)!.mark).toBe(2)
    const shop = forShop(marked)
    expect(shop.cuts[0].loose).toEqual([id])
    expect((shop.design.pieces[0] as Box).openings).toHaveLength(0)
    expect(shopPieces(place(shop.design)).map((g) => g[0].mark)).toEqual([1, 2])
  })
})
