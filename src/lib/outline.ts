import * as THREE from 'three'
import type { Box, Face } from './types'

/**
 * A box's outline seen from the top: corners in box axes (x across the width,
 * z along the depth), centered on the box. Missing = the plain rectangle.
 * The box's w and l stay the outline's overall size.
 */
export type Pt2 = [number, number]

const EPS = 1e-6
const r4 = (x: number) => Math.round(x * 10000) / 10000

export function rectOutline(w: number, l: number): Pt2[] {
  return [
    [-w / 2, -l / 2],
    [w / 2, -l / 2],
    [w / 2, l / 2],
    [-w / 2, l / 2],
  ]
}

/** The corners as drawn: the custom ones, or the rectangle's four. */
export function outlineOf(b: Box): Pt2[] {
  return b.outline && b.outline.length >= 3 ? b.outline : rectOutline(b.w, b.l)
}

/** Corners with the ones sitting on top of the one before them taken out. */
export function dedupe(pts: Pt2[]): Pt2[] {
  const out = pts.filter((p, i) => {
    const q = pts[(i - 1 + pts.length) % pts.length]
    return Math.hypot(p[0] - q[0], p[1] - q[1]) >= 0.05
  })
  return out.length ? out : pts.slice(0, 1)
}

/** Whether a box has a shape other than a plain rectangle. */
export function isShaped(b: Box): boolean {
  if (!b.outline || b.outline.length < 3) return false
  const pts = simplify(dedupe(b.outline))
  if (pts.length !== 4) return true
  const corners = rectOutline(b.w, b.l)
  return !corners.every(([x, z]) => pts.some(([a, c]) => Math.abs(a - x) < 1e-3 && Math.abs(c - z) < 1e-3))
}

/** Signed area (positive when the corners run counterclockwise looking down from the top). */
export function area(pts: Pt2[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const [x1, z1] = pts[i]
    const [x2, z2] = pts[(i + 1) % pts.length]
    s += x1 * z2 - x2 * z1
  }
  // x right, z toward the front: looking down, counterclockwise has negative x*z cross; flip so CCW from above is positive
  return -s / 2
}

function cross(o: Pt2, a: Pt2, b: Pt2) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
}

function segmentsCross(p1: Pt2, p2: Pt2, p3: Pt2, p4: Pt2): boolean {
  const d1 = cross(p3, p4, p1)
  const d2 = cross(p3, p4, p2)
  const d3 = cross(p1, p2, p3)
  const d4 = cross(p1, p2, p4)
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS))
}

/**
 * A shape the shop can build: at least 3 corners and no side crossing another.
 * A corner moved onto the one next to it is fine (it's dropped when you're done).
 */
export function isValid(raw: Pt2[]): boolean {
  const pts = dedupe(raw)
  const n = pts.length
  if (n < 3 || Math.abs(area(pts)) < 0.01) return false
  for (let i = 0; i < n; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % n]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.1) return false
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (segmentsCross(a, b, pts[j], pts[(j + 1) % n])) return false
    }
  }
  return true
}

/** Drops corners on top of another or on a straight line between their neighbors. */
export function simplify(pts: Pt2[]): Pt2[] {
  let out = dedupe(pts)
  let changed = true
  while (changed && out.length > 3) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length]
      const b = out[i]
      const c = out[(i + 1) % out.length]
      if (Math.abs(cross(a, b, c)) < 1e-4) {
        out = out.filter((_, k) => k !== i)
        changed = true
        break
      }
    }
  }
  return out
}

/**
 * Sets a box's outline and fits the box to it: w and l become the outline's
 * overall size and the outline is recentered. Returns how far the box's center
 * moved (box axes), so a box on its own can be moved back to stay in place.
 * A plain rectangle goes back to no outline.
 */
export function withOutline(b: Box, pts: Pt2[]): { box: Box; shift: THREE.Vector3 } {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of pts) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  const cx = (minX + maxX) / 2
  const cz = (minZ + maxZ) / 2
  const w = r4(maxX - minX)
  const l = r4(maxZ - minZ)
  const shift = new THREE.Vector3(cx, 0, cz)
  const outline = pts.map(([x, z]) => [r4(x - cx), r4(z - cz)] as Pt2)
  const box: Box = { ...b, w, l, outline }
  // openings keep their place on the metal: they're measured from the face centers, which moved
  box.openings = b.openings.map((o) => {
    if (o.full) return o
    if (o.face === 'top') return { ...o, u: r4(o.u - cx), v: r4(o.v + cz) }
    if (o.face === 'bottom') return { ...o, u: r4(o.u - cx), v: r4(o.v - cz) }
    if (o.face === 'front') return { ...o, u: r4(o.u - cx) }
    if (o.face === 'back') return { ...o, u: r4(o.u + cx) }
    if (o.face === 'right') return { ...o, u: r4(o.u + cz) }
    return { ...o, u: r4(o.u - cz) }
  })
  if (!isShaped(box)) delete box.outline
  return { box, shift }
}

/**
 * A box stretched to a new width or depth: corners in the half nearer the side
 * that moves go with it, the rest stay with the side that doesn't. A cut corner
 * keeps its size.
 */
export function stretchOutline(pts: Pt2[], axis: 'x' | 'z', oldSize: number, newSize: number, sign: 1 | -1): Pt2[] {
  const d = newSize - oldSize
  const i = axis === 'x' ? 0 : 1
  return pts.map((p) => {
    const q: Pt2 = [p[0], p[1]]
    // centered coords: the far side moves -sign*d/2, the near side +sign*d/2
    q[i] = r4(p[i] * sign > EPS ? p[i] + (sign * d) / 2 : p[i] * sign < -EPS ? p[i] - (sign * d) / 2 : p[i])
    return q
  })
}

const SIDE: Record<'front' | 'back' | 'left' | 'right', { axis: 0 | 1; sign: 1 | -1 }> = {
  front: { axis: 1, sign: 1 },
  back: { axis: 1, sign: -1 },
  right: { axis: 0, sign: 1 },
  left: { axis: 0, sign: -1 },
}

export type Wall = {
  a: Pt2
  b: Pt2
  /** The side of the box it lies on, or null for a wall the shape cut at an angle or set in. */
  face: Face | null
}

/** Every side wall of a box: one per side of its outline. */
export function walls(b: Box): Wall[] {
  const pts = dedupe(outlineOf(b))
  return pts.map((a, i) => {
    const c = pts[(i + 1) % pts.length]
    let face: Face | null = null
    for (const [f, s] of Object.entries(SIDE) as [keyof typeof SIDE, (typeof SIDE)[keyof typeof SIDE]][]) {
      const edge = (s.sign * (s.axis === 0 ? b.w : b.l)) / 2
      if (Math.abs(a[s.axis] - edge) < 1e-3 && Math.abs(c[s.axis] - edge) < 1e-3) face = f
    }
    return { a, b: c, face }
  })
}

/** Where a wall's outward side points (box axes). */
export function wallNormal(b: Box, w: Wall): THREE.Vector3 {
  const dx = w.b[0] - w.a[0]
  const dz = w.b[1] - w.a[1]
  const n = new THREE.Vector3(dz, 0, -dx).normalize()
  // corners running like the plain rectangle's (back side first, left to right) have the outside on this side
  return area(outlineOf(b)) < 0 ? n : n.negate()
}

/** The stretches of one side of the box that still have metal (in that face's u coordinates). */
export function sideSpans(b: Box, face: Face): [number, number][] {
  const toU = (p: Pt2) => {
    switch (face) {
      case 'front':
        return p[0]
      case 'back':
        return -p[0]
      case 'right':
        return -p[1]
      case 'left':
        return p[1]
      default:
        return 0
    }
  }
  return walls(b)
    .filter((w) => w.face === face)
    .map((w) => {
      const u1 = toU(w.a)
      const u2 = toU(w.b)
      return [Math.min(u1, u2), Math.max(u1, u2)] as [number, number]
    })
    .sort((p, q) => p[0] - q[0])
}

/** Whether a point (x, z) is inside the outline. */
export function inside(pts: Pt2[], x: number, z: number): boolean {
  let c = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i]
    const [xj, zj] = pts[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c
  }
  return c
}

/** A wall's length, and the two legs when it runs at an angle (how far it cuts in each way). */
export function wallSize(w: Wall): { len: number; dx: number; dz: number; angled: boolean } {
  const dx = Math.abs(w.b[0] - w.a[0])
  const dz = Math.abs(w.b[1] - w.a[1])
  return { len: Math.hypot(dx, dz), dx, dz, angled: dx > 1e-3 && dz > 1e-3 }
}
