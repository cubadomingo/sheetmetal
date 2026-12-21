// Drawing tools, the way SketchUp does it: draw a flat outline, then pull it
// into 3D; push or pull any face to move it; draw on a face and pull it out to
// merge a box on. The math lives here so it can be tested without a screen.

import * as THREE from 'three'
import polygonClipping from 'polygon-clipping'
import { newBox } from './defaults'
import { faceAxes } from './geometry'
import { area, dedupe, isValid, outlineOf, simplify, wallNormal, walls, type Pt2 } from './outline'
import type { Box, Face } from './types'
import { parseIn } from './units'

export type Tool = 'select' | 'rect' | 'pen' | 'pull' | 'hole' | 'round' | 'move' | 'merge'

/** What a push/pull grabs on a box: its top or bottom, or one of its side walls (by outline side). */
export type Grab = { kind: 'top' } | { kind: 'bottom' } | { kind: 'wall'; i: number; face: Face | null }

const r4 = (x: number) => Math.round(x * 10000) / 10000

/** Snap to a step (1/2" by default). */
export const snapTo = (x: number, step = 0.5) => Math.round(x / step) * step

/** The four corners of a rectangle from two opposite corners. */
export function rectFrom(a: Pt2, b: Pt2): Pt2[] {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])]
  const [z0, z1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])]
  return [
    [x0, z0],
    [x1, z0],
    [x1, z1],
    [x0, z1],
  ]
}

/**
 * Numbers typed while drawing: "48,36" or "48 x 36" for a size, "12" for a
 * length or height. Feet and fractions work the way they do everywhere else.
 */
export function parseTyped(text: string): number[] | null {
  const parts = text
    .split(/\s*[,x×*]\s*/i)
    .map((s) => s.trim())
    .filter(Boolean)
  if (!parts.length) return null
  const nums = parts.map((p) => parseIn(p))
  return nums.every((n) => n !== null) ? (nums as number[]) : null
}

/** Which part of a box a point (box axes) is on. */
export function grabAt(b: Box, p: THREE.Vector3): Grab {
  if (Math.abs(p.y - b.h / 2) < 0.05) return { kind: 'top' }
  if (Math.abs(p.y + b.h / 2) < 0.05) return { kind: 'bottom' }
  const ws = walls(b)
  let best = 0
  let dist = Infinity
  ws.forEach((w, i) => {
    const a = new THREE.Vector2(w.a[0], w.a[1])
    const c = new THREE.Vector2(w.b[0], w.b[1])
    const q = new THREE.Vector2(p.x, p.z)
    const ac = c.clone().sub(a)
    const t = Math.max(0, Math.min(1, q.clone().sub(a).dot(ac) / Math.max(1e-9, ac.lengthSq())))
    const d = a.clone().addScaledVector(ac, t).distanceTo(q)
    if (d < dist) {
      dist = d
      best = i
    }
  })
  return { kind: 'wall', i: best, face: ws[best]?.face ?? null }
}

/** The way a grabbed part moves when pulled out (box axes). */
export function grabNormal(b: Box, g: Grab): THREE.Vector3 {
  if (g.kind === 'top') return new THREE.Vector3(0, 1, 0)
  if (g.kind === 'bottom') return new THREE.Vector3(0, -1, 0)
  return wallNormal(b, walls(b)[g.i])
}

/** A point on the grabbed part (box axes), to pull from. */
export function grabCenter(b: Box, g: Grab): THREE.Vector3 {
  if (g.kind === 'top') return new THREE.Vector3(0, b.h / 2, 0)
  if (g.kind === 'bottom') return new THREE.Vector3(0, -b.h / 2, 0)
  const w = walls(b)[g.i]
  return new THREE.Vector3((w.a[0] + w.b[0]) / 2, 0, (w.a[1] + w.b[1]) / 2)
}

/**
 * A wall pushed out (d > 0) or in (d < 0): its two corners move straight out
 * and the walls next to it stretch to follow. Null when the shape would fold over.
 */
export function pushWall(b: Box, i: number, d: number): Pt2[] | null {
  const pts = dedupe(outlineOf(b))
  const n = wallNormal(b, walls(b)[i])
  const j = (i + 1) % pts.length
  const next = pts.map((p, k) => (k === i || k === j ? ([r4(p[0] + n.x * d), r4(p[1] + n.z * d)] as Pt2) : p))
  // turned inside out (pushed in past the far side) doesn't count
  return isValid(next) && Math.sign(area(next)) === Math.sign(area(pts)) ? simplify(next) : null
}

/**
 * A box on its own with a top or bottom pulled: it gets taller (or shorter),
 * the other side stays where it was. Returns the new height and how far its center moves up.
 */
export function pullHeight(b: Box, g: 'top' | 'bottom', d: number): { h: number; dy: number } | null {
  const h = r4(b.h + d)
  if (h < 0.25) return null
  return { h, dy: g === 'top' ? d / 2 : -d / 2 }
}

/** A new box from an outline drawn on the floor (world x, z), pulled up h from the floor at y0. */
export function boxFromOutline(pts: Pt2[], y0: number, h: number): Box {
  const xs = pts.map((p) => p[0])
  const zs = pts.map((p) => p[1])
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2
  const w = r4(Math.max(...xs) - Math.min(...xs))
  const l = r4(Math.max(...zs) - Math.min(...zs))
  const b: Box = { ...newBox(w, h, l), name: 'Box', pos: [r4(cx), r4(y0 + h / 2), r4(cz)] }
  const local = pts.map(([x, z]) => [r4(x - cx), r4(z - cz)] as Pt2)
  const plain = local.length === 4 && local.every(([x, z]) => Math.abs(Math.abs(x) - w / 2) < 1e-3 && Math.abs(Math.abs(z) - l / 2) < 1e-3)
  if (!plain) b.outline = local
  return b
}

/**
 * A rectangle drawn on the top of a box and pushed all the way through:
 * it's cut out of the outline (a notch, an L). Null when that would leave a
 * hole in the middle or split it in two.
 */
export function notchOut(b: Box, cut: Pt2[]): Pt2[] | null {
  const ring = dedupe(outlineOf(b))
  const res = polygonClipping.difference([[...ring, ring[0]]], [[...cut, cut[0]]])
  if (res.length !== 1 || res[0].length !== 1) return null
  const out = simplify(res[0][0].slice(0, -1).map(([x, z]) => [r4(x), r4(z)] as Pt2))
  if (!isValid(out)) return null
  // keep the corners going the same way round as before
  return Math.sign(area(out)) === Math.sign(area(ring)) ? out : out.reverse()
}

/** A rectangle drawn on a face, in that face's own coordinates: its middle and size. */
export type FaceRect = { face: Face; u: number; v: number; w: number; h: number }

export function faceRect(face: Face, a: [number, number], c: [number, number]): FaceRect {
  return { face, u: r4((a[0] + c[0]) / 2), v: r4((a[1] + c[1]) / 2), w: r4(Math.abs(c[0] - a[0])), h: r4(Math.abs(c[1] - a[1])) }
}

/** A face rectangle as an outline from the top (only for the top face: u is x, v is -z). */
export function topRectOutline(r: FaceRect): Pt2[] {
  return rectFrom([r.u - r.w / 2, -(r.v - r.h / 2)], [r.u + r.w / 2, -(r.v + r.h / 2)])
}

/** Whether a face rectangle sits on the metal of a box face (inside its edges). */
export function rectOnFace(b: Box, r: FaceRect): boolean {
  const f = faceAxes(r.face, b.w, b.h, b.l)
  return r.w >= 0.25 && r.h >= 0.25 && Math.abs(r.u) + r.w / 2 <= f.du / 2 + 1e-3 && Math.abs(r.v) + r.h / 2 <= f.dv / 2 + 1e-3
}

/** Pen tool: the next point, locked straight along x or z when it's close to it. */
export function penPoint(last: Pt2 | null, p: Pt2, lockDeg = 6): { pt: Pt2; locked: 'x' | 'z' | null } {
  if (!last) return { pt: p, locked: null }
  const dx = p[0] - last[0]
  const dz = p[1] - last[1]
  const ang = (Math.atan2(Math.abs(dz), Math.abs(dx)) * 180) / Math.PI
  if (ang < lockDeg) return { pt: [p[0], last[1]], locked: 'x' }
  if (ang > 90 - lockDeg) return { pt: [last[0], p[1]], locked: 'z' }
  return { pt: p, locked: null }
}

/** Pen tool: a typed length along the way the line is heading now. */
export function penLength(last: Pt2, toward: Pt2, len: number): Pt2 {
  const dx = toward[0] - last[0]
  const dz = toward[1] - last[1]
  const d = Math.hypot(dx, dz)
  if (d < 1e-6) return [last[0] + len, last[1]]
  return [r4(last[0] + (dx / d) * len), r4(last[1] + (dz / d) * len)]
}
