import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { fmt, parseIn } from '../units'
import { build, faceAxes } from '../geometry'
import { exampleDesign, newBox, setFaceOpen, openingLabel, newElbow, newSlotPlenum, newTransition, opening, openingFits, rect, round, roundFor } from '../defaults'
import { boxMatrix, edgeGaps, faceAt, fromLayout, layout, onCutWall, openingCenter, spacerLayout, stretchBox } from '../boxedit'
import type { Box, Design } from '../types'
import { addPiece, mergedBuilt, mountBox, place, shopPieces, updatePiece } from '../assembly'
import { boxBounds, drawViews, isoView, reach } from '../drawing'
import { extensionJointText, extensionSize, gapText, reachText, spacerNotes, specRows, sizeText, title } from '../defaults'
import { extensionOf, extensionSizeLabels } from '../extension'
import { isShaped, isValid, outlineOf, sideSpans, wallNormal, wallSize, walls, withOutline, type Pt2 } from '../outline'
import { mergeBoxes } from '../merge'
import { boxFromOutline, faceRect, grabAt, notchOut, parseTyped, penLength, penPoint, pullHeight, pushWall, rectFrom, rectOnFace, topRectOutline } from '../tools'

const pos = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m)
const fwd = (m: THREE.Matrix4) => new THREE.Vector3(0, 0, 1).transformDirection(m)

describe('units', () => {
  it('formats fractions', () => {
    expect(fmt(12.5)).toBe('12-1/2')
    expect(fmt(0.4375)).toBe('7/16')
    expect(fmt(8)).toBe('8')
    expect(fmt(20.25)).toBe('20-1/4')
  })
  it('parses shop input', () => {
    expect(parseIn('12 1/2')).toBe(12.5)
    expect(parseIn('12-1/2"')).toBe(12.5)
    expect(parseIn("2'6")).toBe(30)
    expect(parseIn('3/4')).toBe(0.75)
    expect(parseIn('abc')).toBeNull()
  })
})

describe('geometry', () => {
  it('square to round ends land on the right sizes', () => {
    const t = { ...newTransition(rect(14, 8), round(8)), length: 12 }
    const b = build(t)
    const arr = b.geometry.getAttribute('position').array as Float32Array
    let maxR = 0
    let maxX0 = 0
    for (let i = 0; i < arr.length; i += 3) {
      if (Math.abs(arr[i + 2] - 12) < 1e-4) maxR = Math.max(maxR, Math.hypot(arr[i], arr[i + 1]))
      if (Math.abs(arr[i + 2]) < 1e-4) maxX0 = Math.max(maxX0, Math.abs(arr[i]))
    }
    expect(maxR).toBeCloseTo(4, 3)
    expect(maxX0).toBeCloseTo(7, 3)
  })
  it('90 elbow outlet turns up by the centerline radius', () => {
    const e = { ...newElbow(round(8)), radius: 8 }
    const out = build(e).ports[1].matrix
    expect(pos(out).y).toBeCloseTo(8)
    expect(pos(out).z).toBeCloseTo(8)
    expect(fwd(out).y).toBeCloseTo(1)
  })
  it('gored elbow outlet is still a true circle of the right size', () => {
    const e = { ...newElbow(round(8)), radius: 8, gores: 5 }
    const b = build(e)
    const arr = b.geometry.getAttribute('position').array as Float32Array
    // points on the outlet plane y = 8 (outlet faces +Y)
    let maxDist = 0
    for (let i = 0; i < arr.length; i += 3)
      if (Math.abs(arr[i + 1] - 8) < 1e-3) maxDist = Math.max(maxDist, Math.hypot(arr[i], arr[i + 2] - 8))
    expect(maxDist).toBeCloseTo(4, 2)
  })
  it('slot plenum: inlet at origin, slot outlet points along the inlet air', () => {
    const b = build({ ...newSlotPlenum(), parentId: 'pipe' })
    expect(b.ports[0].dir).toBe('in')
    expect(pos(b.ports[0].matrix).length()).toBeCloseTo(0)
    expect(fwd(b.ports[1].matrix).z).toBeCloseTo(1)
  })
  it('equivalent round for 14x8 is 12"', () => {
    expect(roundFor(rect(14, 8))).toEqual(round(12))
  })
})

describe('assembly', () => {
  it('places the example and every joint matches', () => {
    const d = exampleDesign()
    const placed = place(d)
    expect(placed.size).toBe(d.pieces.length)
    for (const p of placed.values()) expect(p.mismatch).toBeNull()
  })
  it('auto-inserts a transition when sizes differ', () => {
    const d = exampleDesign()
    const box = d.pieces[0] as Box
    const takeoff = box.openings[1]
    const { design } = addPiece(d, { ...newElbow(round(6)) }, { pieceId: box.id, port: takeoff.id }, true)
    expect(design.pieces.length).toBe(d.pieces.length + 2)
    const t = design.pieces[design.pieces.length - 2]
    expect(t.kind).toBe('transition')
    for (const p of place(design).values()) expect(p.mismatch).toBeNull()
  })
  it('draws views with lines; a box gets a view of all six faces', () => {
    const d = exampleDesign()
    const views = drawViews(d.pieces[0], place(d).get(d.pieces[0].id)!.built)
    expect(views.map((v) => v.name)).toEqual(['Front', 'Right side', 'Top', 'Back (seen from behind)', 'Left side', 'Bottom (seen from below)'])
    for (const v of views) expect(v.segs.length).toBeGreaterThan(3)
    const front = views[0]
    expect(front.body).toEqual({ minX: -42, maxX: 42, minY: -12, maxY: 12 })
    expect(front.holes!.map((h) => [h.across, h.up])).toEqual([
      [48, 12],
      [66, 12],
    ])
    const el = newElbow(round(8))
    expect(drawViews(el, build(el)).length).toBe(3)
  })
})

describe('boxes', () => {
  it('a slot plenum on a 12" pipe keeps its 6" inlet and gets a reducer', async () => {
    const { newStraight, newSlotPlenum, round, setInlet } = await import('../defaults')
    const pipe = newStraight(round(12))
    const d = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [pipe] }
    const slot = setInlet(newSlotPlenum(), round(12))
    const { design } = addPiece(d, slot, { pieceId: pipe.id, port: 'out' }, true)
    expect(design.pieces.map((p) => p.kind)).toEqual(['straight', 'transition', 'box'])
    for (const p of place(design).values()) expect(p.mismatch).toBeNull()
  })
})

describe('designing a box', () => {
  const plain = () => ({ ...newBox(84, 24, 36), pos: [0, 12, 0] as [number, number, number] })

  it('a box on its own sits square, centered on pos, every opening an outlet', () => {
    const b = { ...plain(), openings: [opening({ face: 'top', u: 0, v: 0, profile: round(10), collar: 2 })] }
    const built = build(b)
    expect(built.ports.map((p) => p.dir)).toEqual(['out'])
    const tip = pos(built.ports[0].matrix)
    expect(tip.y).toBeCloseTo(12 + 2)
    expect(fwd(built.ports[0].matrix).y).toBeCloseTo(1)
  })

  it('stretching the right face keeps the left face and the openings where they were', () => {
    const o = opening({ face: 'front', u: -30, v: 0, profile: round(10), collar: 2 })
    const b = { ...plain(), openings: [o] }
    const before = openingCenter(b, o).x
    const { box, shift } = stretchBox(b, 'right', 96)
    expect(box.w).toBe(96)
    expect(shift.x).toBeCloseTo(6)
    // left face: -42 before, and -48 + 6 after
    expect(-box.w / 2 + shift.x).toBeCloseTo(-42)
    expect(openingCenter(box, box.openings[0]).x + shift.x).toBeCloseTo(before)
  })

  it('a box can be stretched down to 1" (and no thinner than 1/4")', () => {
    expect(stretchBox(plain(), 'front', 1).box.l).toBe(1)
    expect(stretchBox(plain(), 'front', 0).box.l).toBe(0.25)
  })

  it('shrinking keeps openings on the face', () => {
    const o = opening({ face: 'front', u: 30, v: 0, profile: round(10), collar: 2 })
    const { box } = stretchBox({ ...plain(), openings: [o] }, 'right', 40)
    expect(openingFits(box, box.openings[0])).toBe(true)
  })

  it('shop layout gives the center from the edges', () => {
    const o = opening({ face: 'front', u: -30, v: 2, profile: round(10), collar: 2 })
    const b = { ...plain(), openings: [o] }
    const at = layout(b, o)
    expect(at.across).toBeCloseTo(12)
    expect(at.acrossFrom).toBe('left side')
    expect(at.up).toBeCloseTo(14)
    expect(at.upFrom).toBe('bottom')
    expect(fromLayout(b, 'front', 12, 14)).toEqual({ u: -30, v: 2 })
  })

  it('finds the face under a point', () => {
    const b = plain()
    expect(faceAt(b, new THREE.Vector3(10, 12, 3))).toBe('top')
    expect(faceAt(b, new THREE.Vector3(42, 0, 3))).toBe('right')
    expect(faceAt(b, new THREE.Vector3(0, 0, -18))).toBe('back')
  })

  it('opening a face takes its metal away and drops holes on it; closing puts it back', () => {
    const hole = opening({ face: 'top', u: 0, v: 0, profile: round(8), collar: 2 })
    const b = { ...plain(), openings: [hole] }
    const area = (x: Box) => {
      const g = build(x).geometry
      const a = g.getAttribute('position')
      let sum = 0
      const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
      for (let i = 0; i < a.count; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(a, i + k)
        sum += v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).length() / 2
      }
      return sum
    }
    const closedArea = area({ ...b, openings: [] })
    const open = setFaceOpen(b, 'top', true)
    expect(open.openings.map((o) => [o.face, !!o.full])).toEqual([['top', true]])
    expect(area(open)).toBeCloseTo(closedArea - 84 * 36, 0)
    expect(openingLabel(open, open.openings[0])).toBe('Open face')
    expect(setFaceOpen(open, 'top', false).openings).toEqual([])
  })

  it('a flange on an open face adds a frame of metal, inside or out', () => {
    const area = (x: Box) => {
      const a = build(x).geometry.getAttribute('position')
      let sum = 0
      const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
      for (let i = 0; i < a.count; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(a, i + k)
        sum += v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).length() / 2
      }
      return sum
    }
    const open = setFaceOpen(plain(), 'top', true)
    const withFlange = (dir: 'in' | 'out') => ({ ...open, openings: open.openings.map((o) => ({ ...o, flange: 1, flangeDir: dir })) })
    // top is 84 x 36: a 1" lip in is 84*36 - 82*34, out is 86*38 - 84*36
    expect(area(withFlange('in')) - area(open)).toBeCloseTo(84 * 36 - 82 * 34, 0)
    expect(area(withFlange('out')) - area(open)).toBeCloseTo(86 * 38 - 84 * 36, 0)
    const b = build(withFlange('out'))
    b.geometry.computeBoundingBox()
    expect(b.geometry.boundingBox!.max.x).toBeCloseTo(43)
  })

  it('removing an opening removes what hangs on it', () => {
    const d = exampleDesign()
    const box = d.pieces[0] as Box
    const { design } = addPiece(d, newTransition(round(10)), { pieceId: box.id, port: box.openings[1].id }, true)
    expect(design.pieces.length).toBe(2)
    const next = updatePiece(design, box.id, (p) => ({ ...(p as Box), openings: (p as Box).openings.filter((o) => o.id !== box.openings[1].id) }))
    expect(next.pieces.length).toBe(1)
  })

  it('a box mounted on top sits on it, faces the same way, and cuts its own hole', () => {
    const big = { ...newBox(84, 12, 24), pos: [0, 6, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design, id } = mountBox(d0, big.id, 'top')
    const pl = place(design)
    const kid = pl.get(id)!
    kid.built.geometry.computeBoundingBox()
    const bb = kid.built.geometry.boundingBox!.clone().applyMatrix4(kid.world)
    expect(bb.min.y).toBeCloseTo(12)
    expect(bb.max.y).toBeCloseTo(24)
    // the small box's own front (+Z in its axes) faces world +Z
    const toWorld = kid.world.clone().multiply(kid.built.drawing.clone().invert())
    expect(new THREE.Vector3(0, 0, 1).transformDirection(toWorld).z).toBeCloseTo(1)
    expect(new THREE.Vector3(1, 0, 0).transformDirection(toWorld).x).toBeCloseTo(1)
    const hole = (design.pieces[0] as Box).openings[0]
    expect(hole.profile).toEqual(rect(12, 12))
    expect(kid.mismatch).toBeNull()

    // stretch the small box: the hole follows; sink it 3" into the big box
    const next = updatePiece(design, id, (p) => ({ ...(p as Box), w: 20, sink: 3 }))
    expect((next.pieces[0] as Box).openings[0].profile).toEqual(rect(20, 12))
    const k2 = place(next).get(id)!
    k2.built.geometry.computeBoundingBox()
    expect(k2.built.geometry.boundingBox!.clone().applyMatrix4(k2.world).min.y).toBeCloseTo(9)
    expect(k2.mismatch).toBeNull()
  })

  it('a box sunk into another can flange out under its skin', () => {
    const big = { ...newBox(84, 12, 24), pos: [0, 6, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design, id } = mountBox(d0, big.id, 'top')
    const next = updatePiece(design, id, (p) => {
      const b = p as Box
      return { ...b, sink: 0.0625, openings: b.openings.map((o, i) => (i === 0 ? { ...o, flange: 1 } : o)) }
    })
    const kid = place(next).get(id)!
    kid.built.geometry.computeBoundingBox()
    const bb = kid.built.geometry.boundingBox!.clone().applyMatrix4(kid.world)
    // 12 x 12 box with a 1" flange out: 14 across, and the flange just under the 12" top skin
    expect(bb.max.x - bb.min.x).toBeCloseTo(14)
    expect(bb.min.y).toBeLessThan(12)
    expect(bb.min.y).toBeGreaterThan(11.9)
  })

  it('closing off a joint keeps the big box solid and gives the small box its own face', () => {
    const big = { ...newBox(84, 12, 24), pos: [0, 6, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design, id } = mountBox(d0, big.id, 'top')
    const tris = (b: Box) => build(b).geometry.getAttribute('position').count
    const openBig = design.pieces[0] as Box
    const closed = updatePiece(design, id, (p) => ({ ...(p as Box), openings: (p as Box).openings.map((o, i) => (i === 0 ? { ...o, blank: true } : o)) }))
    const closedBig = closed.pieces[0] as Box
    expect(closedBig.openings[0].blank).toBe(true)
    // the big box's top has no hole cut, so it needs fewer triangles
    expect(tris(closedBig)).toBeLessThan(tris(openBig))
    const kidOpen = design.pieces[1] as Box
    const kidClosed = closed.pieces[1] as Box
    expect(tris(kidClosed)).toBeGreaterThan(tris(kidOpen))
  })

  it('a box set into another box is one shop piece, drawn together', () => {
    const big = { ...newBox(84, 12, 24), pos: [0, 6, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design } = mountBox(d0, big.id, 'top')
    const placed = place(design)
    const groups = shopPieces(placed)
    expect(groups.length).toBe(1)
    expect(groups[0].map((p) => p.mark)).toEqual([1, 1])
    const front = drawViews(groups[0][0].piece, mergedBuilt(groups[0]))[0]
    // the small box sticks up above the big one in the front view
    expect(front.maxY).toBeGreaterThan(6 + 1)
  })

  it('rounds the bends along the long side, faces out, and skips bends next to an open face', () => {
    const sharp = newBox(84, 12, 24)
    const round = { ...sharp, radius: 2 }
    const g = build(round).geometry
    g.computeBoundingBox()
    // same outside size
    expect(g.boundingBox!.max.x).toBeCloseTo(42)
    expect(g.boundingBox!.max.y).toBeCloseTo(6)
    // the corner along the width is cut away by the bend
    const pos = g.getAttribute('position')
    let cornerHit = false
    for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getY(i) - 6) < 1e-4 && Math.abs(pos.getZ(i) - 12) < 1e-4) cornerHit = true
    expect(cornerHit).toBe(false)
    // every triangle of a bend faces out from the box
    const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
    let inward = 0
    for (let t = 0; t < pos.count; t += 3) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, t + k)
      const n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0]))
      const c = v[0].clone().add(v[1]).add(v[2]).divideScalar(3)
      c.x = 0
      if (n.dot(c) < -1e-6) inward++
    }
    expect(inward).toBe(0)
    // open the top: the two bends next to it go away
    const openTop = setFaceOpen(round, 'top', true)
    const bendsOpen = build(openTop).geometry.getAttribute('position').count
    const closedNoTop = build({ ...round }).geometry.getAttribute('position').count
    expect(bendsOpen).toBeLessThan(closedNoTop)
  })

  it('spreads spacer straps evenly across a long open face', () => {
    const b = setFaceOpen(newBox(84, 4, 10), 'front', true)
    const o = { ...b.openings[0], spacers: 6 }
    const withSp = { ...b, openings: [o] }
    const sp = spacerLayout(withSp, o)!
    expect(sp.n).toBe(6)
    expect(sp.pitch).toBeCloseTo(12)
    expect(sp.across).toBe(4)
    expect(sp.at[0]).toBeCloseTo(-30)
    const tris = (x: Box) => build(x).geometry.getAttribute('position').count
    expect(tris(withSp)).toBe(tris(b) + 6 * 6)
    expect(spacerLayout(withSp, { ...o, spacers: 0 })).toBeNull()
    // the plates sit inside the box, behind the open front, running in with the air
    const key = (p: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`
    const before = build(b).geometry.getAttribute('position')
    const seen = new Set(Array.from({ length: before.count }, (_, i) => key(before, i)))
    const pos = build(withSp).geometry.getAttribute('position')
    let fresh = 0
    for (let i = 0; i < pos.count; i++) {
      if (seen.has(key(pos, i))) continue
      fresh++
      expect(pos.getZ(i)).toBeLessThanOrEqual(5)
      expect(pos.getZ(i)).toBeGreaterThanOrEqual(5 - 1.1)
      expect(Math.abs(pos.getY(i))).toBeLessThanOrEqual(2 + 1e-6)
    }
    expect(fresh).toBeGreaterThan(0)
  })
})

describe('shop takeoff', () => {
  it('draws the isometric with hidden lines taken out and the three sizes', () => {
    const b = newBox(20, 10, 30)
    const v = isoView(b, build(b))
    const len = v.segs.reduce((s, [x1, y1, x2, y2]) => s + Math.hypot(x2 - x1, y2 - y1), 0)
    // 9 of a box's 12 edges show; each edge reads at sqrt(2/3) of its length
    const k = Math.sqrt(2 / 3)
    expect(len).toBeCloseTo(3 * (20 + 10 + 30) * k, 0)
    expect(v.dims.map((d) => d.text)).toEqual(['20"', '30"', '10"'])
    expect(v.callouts).toEqual([])
  })

  it('labels a box set into the piece and only dimensions its long sides', () => {
    const b = newBox(84, 12, 24)
    const part = { ...boxBounds(newBox(80, 4, 2), new THREE.Matrix4().makeTranslation(0, 0, 13)), part: true, label: 'Box on front: 80 x 4 x 2' }
    const v = isoView(b, build(b), [part])
    const parts = v.dims.filter((d) => d.part)
    expect(parts.map((d) => d.text)).toEqual(['80"'])
    expect(v.callouts).toHaveLength(1)
    expect(v.callouts[0].text).toContain('80 x 4 x 2')
  })

  it('writes the sheet in Spanish', () => {
    const d = exampleDesign()
    const p = d.pieces[0] as Box
    p.openings[0].spacers = 3
    expect(title(p, 'es')).toBe('Pleno de suministro')
    expect(sizeText(p, 'es')).toBe('84 ancho x 24 alto x 36 fondo')
    const rows = specRows(p, 'es')
    expect(rows[0]).toEqual(['Ancho', '84"'])
    expect(rows.find(([k]) => k.startsWith('Abertura 2'))?.[1]).toMatch(/redondo, cuello de 2"; centro a .* del lado izquierdo/)
    expect(rows.find(([k]) => k === 'Calibre')?.[1]).toBe('24 cal. (normal)')
    expect(rows.some(([, v]) => /3 separadores en el cuello/.test(v))).toBe(true)
    // English stays the default
    expect(specRows(p)[0]).toEqual(['Width', '84"'])
  })
})

describe('where a box goes', () => {
  it('gives the gap from every edge and says when it is centered or flush', () => {
    const host = newBox(80, 6, 12)
    const hole = opening({ face: 'front', u: 0, v: 0, profile: rect(80, 1), collar: 0 })
    const g = edgeGaps(host, hole)
    expect([g.start, g.end, g.low, g.high]).toEqual([0, 0, 2.5, 2.5])
    expect([g.startSide, g.endSide, g.lowSide, g.highSide]).toEqual(['left', 'right', 'bottom', 'top'])
    expect(gapText(g.start, g.end, g.startSide, g.endSide)).toBe('Flush with the left side and the right side (edge to edge)')
    expect(gapText(g.low, g.high, g.lowSide, g.highSide, 'es')).toBe('CENTRADA: 2-1/2" de abajo y 2-1/2" de arriba')
  })

  it('reads an off-center box from each edge', () => {
    const host = newBox(48, 20, 24)
    const hole = opening({ face: 'front', u: -12, v: 3, profile: rect(14, 6), collar: 0 })
    const g = edgeGaps(host, hole)
    expect([g.start, g.end, g.low, g.high]).toEqual([5, 29, 10, 4])
    expect(gapText(g.start, g.end, g.startSide, g.endSide)).toBe('5" from the left side, 29" from the right side')
    expect(gapText(0, 3, 'bottom', 'top', 'es')).toBe('al ras de abajo, 3" de arriba')
  })
})

describe('how far a box sticks out', () => {
  const setup = (face: 'top' | 'front', sink: number) => {
    const big = { ...newBox(80, 6, 12), pos: [0, 3, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design, id } = mountBox(d0, big.id, face)
    const d1 = updatePiece(design, id, (p) => ({ ...(p as Box), h: 4, sink }))
    const pl = place(d1)
    const host = pl.get(big.id)!
    const kid = pl.get(id)!
    const toHost = host.built.drawing.clone().multiply(host.world.clone().invert())
    return reach(host.piece as Box, toHost, kid.piece as Box, boxMatrix(kid), face)
  }
  it('measures straight out from the face it sits on', () => {
    expect(setup('front', 0)).toEqual({ out: 4, sink: 0 })
    expect(setup('top', 0)).toEqual({ out: 4, sink: 0 })
  })
  it('counts what goes in separately', () => {
    expect(setup('top', 1)).toEqual({ out: 3, sink: 1 })
    expect(reachText(3, 1, 'top')).toBe('Sticks out 3" from the top, and goes 1" in')
    expect(reachText(4, 0, 'front', 'es')).toBe('Sale 4" del frente')
  })
})

describe('one piece with an extension', () => {
  const make = () => {
    const big = { ...newBox(80, 6, 12), pos: [0, 3, 0] as [number, number, number] }
    const d0 = { version: 1 as const, id: 'x', name: 'x', job: '', updatedAt: '', pieces: [big] }
    const { design, id } = mountBox(d0, big.id, 'front')
    // full width along the plenum, 4" tall on its face, 1" out
    const d1 = updatePiece(design, id, (p) => ({ ...(p as Box), w: 80, l: 4, h: 1 }))
    const pl = place(d1)
    return { pl, host: pl.get(big.id)!, kid: pl.get(id)! }
  }

  it('describes the extension from the piece: footprint on the face, how far out, sides named like the piece', () => {
    const { host, kid } = make()
    const e = extensionOf(kid, host)!
    expect(e.face).toBe('front')
    expect([e.across, e.up, e.out, e.sink]).toEqual([80, 4, 1, 0])
    expect(e.side(e.end)).toBe('front')
    expect(extensionSizeLabels(e)).toEqual({ w: 'Width', h: 'Sticks out', l: 'Height' })
    expect(extensionSize(e)).toBe('80 x 4, sticks out 1"')
    expect(extensionSize(e, 'es')).toBe('80 x 4, sale 1"')
    expect(title(kid.piece, 'es')).toBe('Cuello en el frente')
    expect(extensionJointText(e)).toBe(
      '80 x 4 cut through, with a collar out of it: sticks out 1" from the front. Flush with the left side and the right side (edge to edge). CENTERED: 1" from the bottom and 1" from the top.',
    )
  })

  it('draws no seam where the extension runs flush with the piece', () => {
    const { pl, host } = make()
    const group = shopPieces(pl)[0]
    const right = drawViews(host.piece, mergedBuilt(group))[1] // right side view: looking at x = +40
    // The plenum's front-right corner (x 40, z 6) is a real corner above and below the
    // extension, but where the extension's flush end carries the side on, there's no line.
    const onCorner = right.segs.filter(([x1, , x2]) => Math.abs(x1 - (-6)) < 1e-3 && Math.abs(x2 - (-6)) < 1e-3)
    expect(onCorner.length).toBeGreaterThan(0)
    // every piece of that line is in the 1" above or the 1" below, none across the 4" in between
    for (const [, y1, , y2] of onCorner) expect(Math.min(Math.abs(y1), Math.abs(y2))).toBeGreaterThanOrEqual(2 - 1e-3)
  })
})

describe('spacer drawing notes', () => {
  it('says where the first spacer is measured from and what plate to cut', () => {
    const b = { ...newBox(80, 6, 12), openings: [opening({ face: 'front', u: 0, v: 0, profile: rect(80, 1), collar: 0, full: false, spacers: 4, spacerWidth: 1 })] }
    const n = spacerNotes(b, b.openings[0])!
    expect(n.from).toBe('left')
    expect(n.sp.pitch).toBe(16)
    expect(n.spacing).toBe('16" on center; the first one 16" from the left side')
    expect(n.plate).toBe('4 pcs: flat 1" x 1" plate, set on edge from long side to long side, 1" in from the mouth')
    expect(spacerNotes(b, b.openings[0], 'es')!.spacing).toBe('A 16" de centro a centro; el primero a 16" del lado izquierdo')
  })
})

describe('custom shapes', () => {
  const surface = (g: THREE.BufferGeometry) => {
    const a = g.getAttribute('position')
    const ix = g.getIndex()
    let s = 0
    const t = new THREE.Triangle()
    const n = ix ? ix.count : a.count
    for (let i = 0; i < n; i += 3) {
      const at = (k: number) => new THREE.Vector3().fromBufferAttribute(a, ix ? ix.getX(k) : k)
      t.set(at(i), at(i + 1), at(i + 2))
      s += t.getArea()
    }
    return s
  }
  // 40 x 10 x 30 with the front-right corner cut 6 x 8
  const cut = (): Box => {
    const b = newBox(40, 10, 30)
    return withOutline(b, [
      [-20, -15],
      [20, -15],
      [20, 7],
      [14, 15],
      [-20, 15],
    ]).box
  }

  it('builds the walls of a cut corner', () => {
    const b = cut()
    expect(isShaped(b)).toBe(true)
    const w = walls(b)
    expect(w.map((x) => x.face)).toEqual(['back', 'right', null, 'front', 'left'])
    expect(wallSize(w[2])).toMatchObject({ len: 10, dx: 6, dz: 8, angled: true })
    expect(sideSpans(b, 'front')).toEqual([[-20, 14]])
    // closed box: top + bottom + every wall
    const plan = 40 * 30 - (6 * 8) / 2
    const perim = 40 + 22 + 10 + 34 + 30
    expect(surface(build(b).geometry)).toBeCloseTo(2 * plan + perim * 10, 1)
  })

  it('walls face out', () => {
    const b = cut()
    const n = wallNormal(b, walls(b)[2])
    expect(n.x).toBeCloseTo(0.8)
    expect(n.z).toBeCloseTo(0.6)
    expect(wallNormal(b, walls(b)[0]).z).toBeCloseTo(-1)
  })

  it('fits the box to the outline and keeps openings in place', () => {
    const b = { ...newBox(40, 10, 30), openings: [opening({ face: 'top', u: 5, v: 0, profile: rect(4, 4), collar: 0 })] }
    // pull the right side out 10 with a notch: overall width grows to 50
    const { box, shift } = withOutline(b, [
      [-20, -15],
      [30, -15],
      [30, 15],
      [-20, 15],
    ])
    expect(box.w).toBe(50)
    expect(box.outline).toBeUndefined()
    expect(shift.x).toBe(5)
    expect(box.openings[0].u).toBe(0)
  })

  it('a stretched box keeps the cut the same size', () => {
    const b = cut()
    const { box } = stretchBox(b, 'right', 50)
    const w = walls(box)
    expect(wallSize(w[2])).toMatchObject({ dx: 6, dz: 8 })
    expect(box.w).toBe(50)
  })

  it('rejects a shape whose sides cross', () => {
    expect(
      isValid([
        [0, 0],
        [10, 10],
        [10, 0],
        [0, 10],
      ]),
    ).toBe(false)
    expect(isValid(outlineOf(cut()))).toBe(true)
  })

  it('a cut wall is not a face to click', () => {
    const b = cut()
    expect(onCutWall(b, new THREE.Vector3(17, 0, 11))).toBe(true)
    expect(onCutWall(b, new THREE.Vector3(0, 0, 15))).toBe(false)
    expect(faceAt(b, new THREE.Vector3(0, 0, 15))).toBe('front')
  })
})

describe('drawing tools', () => {
  it('reads typed sizes', () => {
    expect(parseTyped('48,36')).toEqual([48, 36])
    expect(parseTyped("4' x 2'6")).toEqual([48, 30])
    expect(parseTyped('12 1/2')).toEqual([12.5])
    expect(parseTyped('abc')).toBeNull()
  })

  it('pulls a flat rectangle into a box on the floor', () => {
    const b = boxFromOutline(rectFrom([10, 5], [58, 41]), 0, 12)
    expect([b.w, b.h, b.l]).toEqual([48, 12, 36])
    expect(b.pos).toEqual([34, 6, 23])
    expect(b.outline).toBeUndefined()
  })

  it('keeps a pen outline as a custom shape', () => {
    const L: Pt2[] = [
      [0, 0],
      [48, 0],
      [48, 18],
      [24, 18],
      [24, 36],
      [0, 36],
    ]
    const b = boxFromOutline(L, 0, 10)
    expect(isShaped(b)).toBe(true)
    expect(b.outline![0]).toEqual([-24, -18])
  })

  it('pushes a wall out and the box follows', () => {
    const b = newBox(40, 10, 30)
    const g = grabAt(b, new THREE.Vector3(20, 0, 3))
    expect(g).toMatchObject({ kind: 'wall', face: 'right' })
    const pts = pushWall(b, (g as { i: number }).i, 6)!
    const { box } = withOutline(b, pts)
    expect(box.w).toBe(46)
    expect(box.outline).toBeUndefined()
    // pushed in past the far side folds it: refused
    expect(pushWall(b, (g as { i: number }).i, -41)).toBeNull()
  })

  it('pulls the top up, the bottom stays', () => {
    const b = newBox(40, 10, 30)
    expect(grabAt(b, new THREE.Vector3(1, 5, 2))).toEqual({ kind: 'top' })
    expect(pullHeight(b, 'top', 4)).toEqual({ h: 14, dy: 2 })
    expect(pullHeight(b, 'bottom', -12)).toBeNull()
  })

  it('a rectangle pushed through the top notches the corner', () => {
    const b = newBox(48, 12, 36)
    // drawn on the top over the front-right quarter (top face: u = x, v = -z)
    const r = faceRect('top', [0, 0], [24, -18])
    expect(rectOnFace(b, r)).toBe(true)
    const out = notchOut(b, topRectOutline(r))!
    expect(out).toHaveLength(6)
    const { box } = withOutline(b, out)
    expect([box.w, box.l]).toEqual([48, 36])
    expect(isShaped(box)).toBe(true)
    // a cut in the middle would leave a hole: refused
    expect(notchOut(b, rectFrom([-2, -2], [2, 2]))).toBeNull()
  })

  it('locks the pen straight and takes a typed length', () => {
    expect(penPoint([0, 0], [20, 1])).toEqual({ pt: [20, 0], locked: 'x' })
    expect(penPoint([0, 0], [10, 10]).locked).toBeNull()
    expect(penLength([0, 0], [3, 4], 10)).toEqual([6, 8])
  })
})

describe('merging boxes', () => {
  const two = (kidPos: [number, number, number], kid = newBox(20, 20, 16)) => {
    const host = { ...newBox(24, 24, 24), name: 'Big', pos: [0, 12, 0] as [number, number, number] }
    const k = { ...kid, name: 'Small', pos: kidPos, openings: [opening({ face: 'left', u: 0, v: 0, profile: rect(8, 6), collar: 2 })] }
    const d: Design = { ...exampleDesign(), pieces: [host, k] }
    return { d, host, k }
  }
  const worldBounds = (d: Design, id: string) => {
    const pl = place(d).get(id)!
    pl.built.geometry.computeBoundingBox()
    return pl.built.geometry.boundingBox!.clone().applyMatrix4(pl.world)
  }

  it('a box against a side becomes part of the piece, in the same spot', () => {
    // small box flat against the big one's left side, sitting on the floor
    const { d, k } = two([-22, 10, 0])
    const before = worldBounds(d, k.id)
    const r = mergeBoxes(d, k.id, d.pieces[0].id)
    if ('error' in r) throw new Error(r.error)
    expect(shopPieces(place(r.design))).toHaveLength(1)
    const after = worldBounds(r.design, k.id)
    for (const key of ['x', 'y', 'z'] as const) {
      expect(after.min[key]).toBeCloseTo(before.min[key], 3)
      expect(after.max[key]).toBeCloseTo(before.max[key], 3)
    }
    const kid = r.design.pieces.find((p) => p.id === k.id) as Box
    expect(kid.name).toBe('Small')
    // its own opening is still on its far end, facing left
    const o = kid.openings[1]
    const pl = place(r.design).get(k.id)!
    const n = faceAxes(o.face, 1, 1, 1).n.transformDirection(boxMatrix(pl))
    expect(n.x).toBeCloseTo(-1)
  })

  it('two flat boxes the same height make an L', () => {
    // a long 4" tall run, and a shorter one butted against its side, flush with the end
    const run = { ...newBox(12, 4, 48), pos: [0, 2, 0] as [number, number, number] }
    const leg = { ...newBox(23, 4, 12), pos: [17.5, 2, 18] as [number, number, number] }
    const d: Design = { ...exampleDesign(), pieces: [run, leg] }
    const r = mergeBoxes(d, run.id, leg.id)
    if ('error' in r) throw new Error(r.error)
    expect(shopPieces(place(r.design))).toHaveLength(1)
    const b = worldBounds(r.design, leg.id)
    expect(b.min.x).toBeCloseTo(6, 3)
    expect(b.max.x).toBeCloseTo(29, 3)
    expect(b.max.z).toBeCloseTo(24, 3)
    expect(b.max.y - b.min.y).toBeCloseTo(4, 3)
  })

  it('an L placed a little short of the end comes out flush', () => {
    const run = { ...newBox(12, 4, 48), pos: [0, 2, 0] as [number, number, number] }
    // 1/2" short of the run's end
    const leg = { ...newBox(23, 4, 12), pos: [17.5, 2, 17.5] as [number, number, number] }
    const r = mergeBoxes({ ...exampleDesign(), pieces: [run, leg] }, run.id, leg.id)
    if ('error' in r) throw new Error(r.error)
    expect(worldBounds(r.design, leg.id).max.z).toBeCloseTo(24, 3)
    // hanging 1/2" past the end slides back in
    const over = { ...leg, pos: [17.5, 2, 18.5] as [number, number, number] }
    const r2 = mergeBoxes({ ...exampleDesign(), pieces: [run, over] }, run.id, over.id)
    if ('error' in r2) throw new Error(r2.error)
    expect(worldBounds(r2.design, leg.id).max.z).toBeCloseTo(24, 3)
  })

  it('a box stuck partly into another sinks in', () => {
    const { d, k } = two([-20, 10, 0])
    const r = mergeBoxes(d, d.pieces[0].id, k.id)
    if ('error' in r) throw new Error(r.error)
    const kid = r.design.pieces.find((p) => p.id === k.id) as Box
    expect(kid.sink).toBe(2)
  })

  it('a box standing off slides over to touch', () => {
    const { d, k } = two([-40, 10, 0])
    const r = mergeBoxes(d, k.id, d.pieces[0].id)
    if ('error' in r) throw new Error(r.error)
    const after = worldBounds(r.design, k.id)
    expect(after.max.x).toBeCloseTo(-12, 3)
    // 20" of box plus the 2" collar on its far end
    expect(after.min.x).toBeCloseTo(-34, 3)
  })

  it('refuses a box too big for any face of the other', () => {
    const { d, k } = two([-40, 15, 0], newBox(20, 30, 16))
    expect(mergeBoxes(d, k.id, d.pieces[0].id)).toHaveProperty('error')
  })
})
