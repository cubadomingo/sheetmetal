import * as THREE from 'three'
import type { Placed } from './assembly'
import { faceAxes } from './geometry'
import { inside, isShaped, outlineOf, sideSpans, stretchOutline, withOutline, type Pt2 } from './outline'
import type { Box, Face, Opening, Profile } from './types'

/** Smallest box size: 1/4". */
export const MIN_SIZE = 0.25

export const FACES: Face[] = ['front', 'back', 'left', 'right', 'top', 'bottom']

/** Which box size a face moves, and which way. */
export function faceDim(face: Face): { key: 'w' | 'h' | 'l'; axis: THREE.Vector3 } {
  switch (face) {
    case 'right':
      return { key: 'w', axis: new THREE.Vector3(1, 0, 0) }
    case 'left':
      return { key: 'w', axis: new THREE.Vector3(-1, 0, 0) }
    case 'top':
      return { key: 'h', axis: new THREE.Vector3(0, 1, 0) }
    case 'bottom':
      return { key: 'h', axis: new THREE.Vector3(0, -1, 0) }
    case 'front':
      return { key: 'l', axis: new THREE.Vector3(0, 0, 1) }
    case 'back':
      return { key: 'l', axis: new THREE.Vector3(0, 0, -1) }
  }
}

/** Box axes -> world (a box on its own is just moved to its center). */
export function boxMatrix(pl: Placed): THREE.Matrix4 {
  return pl.world.clone().multiply(pl.built.drawing.clone().invert())
}

/** Where an opening's center is, in box axes. */
export function openingCenter(b: Box, o: Opening): THREE.Vector3 {
  const f = faceAxes(o.face, b.w, b.h, b.l)
  return f.center.clone().addScaledVector(f.u, o.full ? 0 : o.u).addScaledVector(f.v, o.full ? 0 : o.v)
}

function extent(p: Profile): [number, number] {
  return p.shape === 'round' ? [p.d, p.d] : [p.w, p.h]
}

/**
 * Keeps an opening on its face with 1/2" of metal around it (centered if it can't fit).
 * One already running flush to an edge stays there: that's a box merged in to make an L.
 */
export function clampOpening(b: Box, o: Opening): Opening {
  if (o.full) return o
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const [w, h] = extent(o.profile)
  // it can go right to the edge (a slot running edge to edge), but not into a rounded bend; a gap
  // under 1/4" isn't worth a sliver of metal, so it catches flush
  const edge = b.radius ?? 0
  const lim = (half: number, size: number, x: number) => {
    const m = half - size / 2 - edge
    if (m <= 0) return 0
    const c = Math.max(-m, Math.min(m, x))
    return m - Math.abs(c) < 0.25 ? Math.sign(c) * m : c
  }
  let u = lim(f.du / 2, w, o.u)
  let v = lim(f.dv / 2, h, o.v)
  if (isShaped(b)) {
    if (o.face === 'top' || o.face === 'bottom') {
      // keep the middle of it on the metal
      const pts = outlineOf(b)
      const z = o.face === 'top' ? -v : v
      if (!inside(pts, u, z)) return { ...o, u: 0, v: 0 }
    } else {
      // on the stretch of this side nearest to it
      const spans = sideSpans(b, o.face)
      if (spans.length) {
        const fit = spans.map(([a, c]) => {
          const m = (c - a) / 2 - w / 2 - 0.5
          const mid = (a + c) / 2
          return m <= 0 ? mid : Math.max(mid - m, Math.min(mid + m, u))
        })
        u = fit.reduce((best, x) => (Math.abs(x - o.u) < Math.abs(best - o.u) ? x : best), fit[0])
      }
    }
  }
  return { ...o, u, v }
}

/**
 * Stretches a box by dragging one face: the opposite face stays put and so do
 * the openings (as long as they still fit). Returns the new box and how far its
 * center moved, in box axes.
 */
export function stretchBox(b: Box, face: Face, size: number): { box: Box; shift: THREE.Vector3 } {
  const { key, axis } = faceDim(face)
  const next = Math.max(MIN_SIZE, size)
  const shift = axis.clone().multiplyScalar((next - b[key]) / 2)
  const nb: Box = { ...b, [key]: next }
  if (isShaped(b) && key !== 'h') nb.outline = stretchOutline(outlineOf(b), key === 'w' ? 'x' : 'z', b[key], next, axis.x + axis.z > 0 ? 1 : -1)
  nb.openings = b.openings.map((o) => {
    if (o.full) return o
    const p = openingCenter(b, o).sub(shift)
    const f = faceAxes(o.face, nb.w, nb.h, nb.l)
    const rel = p.sub(f.center)
    return clampOpening(nb, { ...o, u: round4(rel.dot(f.u)), v: round4(rel.dot(f.v)) })
  })
  return { box: nb, shift }
}

/** Snap to 1/4". */
export const snap = (x: number, step = 0.25) => Math.round(x / step) * step

/** While dragging a hole, it catches on the face's center line when it gets close (about 3% of the face). */
export const catchCenter = (x: number, faceSize: number) => (Math.abs(x) <= Math.max(0.5, faceSize * 0.03) ? 0 : x)

/** Within `reach` of lining up with an edge of the face (its side flush with the face's side), it lines up. */
export function catchEdge(x: number, size: number, faceSize: number, reach = 1): number {
  const flush = (faceSize - size) / 2
  if (flush <= 1e-6) return x
  if (Math.abs(x - flush) <= reach) return flush
  if (Math.abs(x + flush) <= reach) return -flush
  return x
}
const round4 = (x: number) => Math.round(x * 10000) / 10000

/** Whether a point (box axes) is on one of the walls a custom shape cut at an angle or set in. */
export function onCutWall(b: Box, p: THREE.Vector3): boolean {
  if (!isShaped(b)) return false
  return !FACES.some((f) => {
    const a = faceAxes(f, b.w, b.h, b.l)
    return Math.abs(p.clone().sub(a.center).dot(a.n)) < 0.05
  })
}

/** The face a point (box axes) lies on: the one it is furthest out toward. */
export function faceAt(b: Box, p: THREE.Vector3): Face {
  if (isShaped(b)) {
    // a custom shape: a side only counts when the point is on it, not on a wall cut at an angle
    const onSide = (f: Face) => {
      const a = faceAxes(f, b.w, b.h, b.l)
      return Math.abs(p.clone().sub(a.center).dot(a.n)) < 0.05
    }
    const hit = FACES.find(onSide)
    if (hit) return hit
  }
  const r = [p.x / (b.w / 2), p.y / (b.h / 2), p.z / (b.l / 2)]
  const i = [0, 1, 2].reduce((a, c) => (Math.abs(r[c]) > Math.abs(r[a]) ? c : a), 0)
  const pos = r[i] >= 0
  return i === 0 ? (pos ? 'right' : 'left') : i === 1 ? (pos ? 'top' : 'bottom') : pos ? 'front' : 'back'
}

const sideName: Record<Face, string> = {
  front: 'front',
  back: 'back',
  left: 'left side',
  right: 'right side',
  top: 'top',
  bottom: 'bottom',
}

/** The box side a direction points to. */
function sideOf(d: THREE.Vector3): Face {
  for (const f of FACES) if (faceAxes(f, 2, 2, 2).n.dot(d) > 0.9) return f
  return 'front'
}

/**
 * How the shop lays out an opening: its center measured from two edges of
 * the face (the edge toward the named side of the box).
 */
export function layout(b: Box, o: Opening): { across: number; acrossFrom: string; acrossSide: Face; up: number; upFrom: string; upSide: Face } {
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const acrossSide = sideOf(f.u.clone().negate())
  const upSide = sideOf(f.v.clone().negate())
  return {
    across: o.u + f.du / 2,
    acrossFrom: sideName[acrossSide],
    acrossSide,
    up: o.v + f.dv / 2,
    upFrom: sideName[upSide],
    upSide,
  }
}

const OPPOSITE: Record<Face, Face> = { front: 'back', back: 'front', left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

/** Snap to 1/16" so a centered box reads as exactly centered. */
const r16 = (x: number) => Math.round(x * 16) / 16

/**
 * Where an opening (or a box set on it) sits on its face, as the gap from
 * each edge: across the face (start and end) and up it (low and high), with
 * the box side each edge is toward.
 */
export function edgeGaps(b: Box, o: Opening) {
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const [w, h] = o.full ? [f.du, f.dv] : extent(o.profile)
  const u = o.full ? 0 : o.u
  const v = o.full ? 0 : o.v
  const at = layout(b, o)
  const start = r16(f.du / 2 + u - w / 2)
  const end = r16(f.du / 2 - u - w / 2)
  const low = r16(f.dv / 2 + v - h / 2)
  const high = r16(f.dv / 2 - v - h / 2)
  return {
    du: f.du,
    dv: f.dv,
    w,
    h,
    u,
    v,
    start,
    end,
    low,
    high,
    startSide: at.acrossSide,
    endSide: OPPOSITE[at.acrossSide],
    lowSide: at.upSide,
    highSide: OPPOSITE[at.upSide],
    centeredAcross: start === end,
    centeredUp: low === high,
  }
}
export type EdgeGaps = ReturnType<typeof edgeGaps>

/** Opening center from layout distances. */
export function fromLayout(b: Box, face: Face, across: number, up: number): { u: number; v: number } {
  const f = faceAxes(face, b.w, b.h, b.l)
  return { u: across - f.du / 2, v: up - f.dv / 2 }
}


export { spacerLayout } from './geometry'

/**
 * A box given a new outline: fitted to it, and moved (M: box axes -> world) so
 * the metal that didn't change stays where it was on screen.
 */
export function reshapeBox(b: Box, M: THREE.Matrix4, pts: Pt2[]): Box {
  const { box, shift } = withOutline(b, pts)
  const o = new THREE.Vector3().applyMatrix4(M)
  const sw = shift.clone().applyMatrix4(M).sub(o)
  const moved: Box = { ...box, pos: [b.pos[0] + sw.x, b.pos[1] + sw.y, b.pos[2] + sw.z] }
  return { ...moved, openings: moved.openings.map((op) => clampOpening(moved, op)) }
}
