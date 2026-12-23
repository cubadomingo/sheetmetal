import { describe, expect, it } from 'vitest'
import { catchCenter, catchEdge, clampOpening, spacerLayout } from '../boxedit'
import { defaultGauge, newBox, opening, rect } from '../defaults'
import { extensionTitle } from '../defaults'
import { forShop } from '../fabricate'
import type { Box, Design, Straight } from '../types'

describe('catchCenter', () => {
  it('pulls a hole onto the center line when it is close', () => {
    // 28" face: catches within 0.84"
    expect(catchCenter(-0.25, 28)).toBe(0)
    expect(catchCenter(0.75, 28)).toBe(0)
    expect(catchCenter(1, 28)).toBe(1)
    // small face: still catches within 1/2"
    expect(catchCenter(0.5, 8)).toBe(0)
    expect(catchCenter(0.75, 8)).toBe(0.75)
  })
})

describe('catchEdge', () => {
  it('lines a 12" box up with the end of a 48" side', () => {
    expect(catchEdge(17.5, 12, 48)).toBe(18)
    expect(catchEdge(-17.25, 12, 48)).toBe(-18)
    expect(catchEdge(10, 12, 48)).toBe(10)
  })
})

describe('extensionTitle', () => {
  it('a short box set in is a collar, a long one is an extension', () => {
    expect(extensionTitle('right', 'en', 2)).toBe('Collar on the right side')
    expect(extensionTitle('right', 'en', 23)).toBe('Extension on the right side')
    expect(extensionTitle('right', 'es', 23)).toBe('Extensión en el lado derecho')
  })
})

describe('clampOpening', () => {
  it('lets a hole go flush to the edge, catching a sliver gap, but never past it', () => {
    const b = newBox(12, 4, 48)
    const at = (u: number) => clampOpening(b, opening({ face: 'right', u, v: 0, profile: rect(12, 4), collar: 0 })).u
    expect(at(18)).toBe(18) // flush
    expect(at(25)).toBe(18) // past the edge: back to flush
    expect(at(17.8)).toBe(18) // 1/5" gap: catches flush
    expect(at(17.5)).toBe(17.5) // 1/2" gap stays
  })
})

describe('defaultGauge for a box', () => {
  it('goes by the panel span, not the length', () => {
    expect(defaultGauge(newBox(12, 4, 64))).toBe(26)
    expect(defaultGauge(newBox(84, 24, 36))).toBe(24)
  })
})

describe('spacers', () => {
  it('sit in the collar when the hole has one, no deeper than the collar', () => {
    const b = newBox(60, 10, 10)
    const o = opening({ face: 'front', profile: { shape: 'rect', w: 60, h: 1 }, u: 0, v: 0, collar: 7, spacers: 4, spacerWidth: 9 })
    const sp = spacerLayout(b, o)!
    expect(sp.inCollar).toBe(true)
    expect(sp.strap).toBe(7)
    expect(spacerLayout(b, { ...o, collar: 0 })!.inCollar).toBe(false)
  })
})

describe('a collar the shop makes loose', () => {
  it('gets a flange to screw it on, and keeps its spacers', () => {
    const b = newBox(60, 10, 10)
    b.openings.push(opening({ face: 'front', profile: { shape: 'rect', w: 60, h: 1 }, u: 0, v: 0, collar: 7, spacers: 4, spacerWidth: 7, field: true, fieldCollar: 'shop' }))
    const { design, cuts } = forShop({ id: 'd', name: 'd', job: '', pieces: [b] } as unknown as Design)
    const c = design.pieces.find((p) => p.id === cuts[0].collar) as Straight
    expect(c.flange).toBe(1)
    expect(c.spacers).toBe(4)
    expect((design.pieces[0] as Box).openings).toHaveLength(b.openings.length - 1)
  })
})
