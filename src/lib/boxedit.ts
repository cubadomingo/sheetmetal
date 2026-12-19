import * as THREE from 'three'
import type { Placed } from './assembly'
import { faceAxes } from './geometry'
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

/** Keeps an opening on its face with 1/2" of metal around it (centered if it can't fit). */
export function clampOpening(b: Box, o: Opening): Opening {
  if (o.full) return o
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const [w, h] = extent(o.profile)
  const edge = 0.5 + (b.radius ?? 0)
  const lim = (half: number, size: number, x: number) => {
    const m = half - size / 2 - edge
    return m <= 0 ? 0 : Math.max(-m, Math.min(m, x))
  }
  return { ...o, u: lim(f.du / 2, w, o.u), v: lim(f.dv / 2, h, o.v) }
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
const round4 = (x: number) => Math.round(x * 10000) / 10000

/** The face a point (box axes) lies on: the one it is furthest out toward. */
export function faceAt(b: Box, p: THREE.Vector3): Face {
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
