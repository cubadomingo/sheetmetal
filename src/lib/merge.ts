// Merging two boxes that touch into one piece: the smaller one becomes a box
// set into a face of the bigger one (it cuts its own hole and is drawn and
// listed with it), the way a box pulled out of a face is.

import * as THREE from 'three'
import { mountBox, place, updatePiece, type Placed } from './assembly'
import { FACES, boxMatrix, catchEdge, openingCenter } from './boxedit'
import { rect } from './defaults'
import { faceAxes } from './geometry'
import { isShaped } from './outline'
import type { Box, Design, Face, Opening } from './types'

const TOL = 0.13
const r4 = (x: number) => Math.round(x * 10000) / 10000

/** How one box sits against a face of another: where on the face, how big, how far out and how far in. */
export interface Contact {
  face: Face
  u: number
  v: number
  w: number
  h: number
  out: number
  sink: number
}

/** World extent of a box on its own along a direction (it sits square in the world). */
function span(pl: Placed, d: THREE.Vector3): [number, number] {
  const b = pl.piece as Box
  const c = new THREE.Vector3(...b.pos).dot(d)
  const half = (Math.abs(d.x) * b.w + Math.abs(d.y) * b.h + Math.abs(d.z) * b.l) / 2
  return [c - half, c + half]
}

/**
 * How a small box goes onto a face of a host box: all of it has to fit inside
 * that face. It can touch the face, stick into it, or stand off it (then it
 * slides over to touch). The face it's nearest wins. Both are on their own.
 */
export function contactOn(host: Placed, kid: Placed, over = TOL): (Contact & { gap: number }) | null {
  const hb = host.piece as Box
  const center = new THREE.Vector3(...hb.pos)
  let best: (Contact & { gap: number }) | null = null
  for (const face of FACES) {
    const f = faceAxes(face, hb.w, hb.h, hb.l)
    const plane = center.clone().add(f.center).dot(f.n)
    const [k0, k1] = span(kid, f.n)
    // most of it has to be outside this face
    if (k1 < plane + 0.25) continue
    const gap = Math.max(0, r4(k0 - plane))
    const sink = Math.max(0, r4(plane - k0))
    if (sink > Math.abs(f.n.x) * hb.w + Math.abs(f.n.y) * hb.h + Math.abs(f.n.z) * hb.l - 0.25) continue
    const fc = center.clone().add(f.center)
    const [u0, u1] = span(kid, f.u).map((x) => x - fc.dot(f.u))
    const [v0, v1] = span(kid, f.v).map((x) => x - fc.dot(f.v))
    if (u0 < -f.du / 2 - over || u1 > f.du / 2 + over || v0 < -f.dv / 2 - over || v1 > f.dv / 2 + over) continue
    const c = { face, u: r4((u0 + u1) / 2), v: r4((v0 + v1) / 2), w: r4(u1 - u0), h: r4(v1 - v0), out: r4(k1 - Math.max(k0, plane)), sink, gap }
    if (!best || c.gap < best.gap) best = c
  }
  return best
}

export type MergeResult = { design: Design; id: string } | { error: string }

/**
 * Merges two boxes into one piece. The one that fits on a face of the other
 * goes into it; it keeps its id, name, gauge, notes and openings, so anything
 * hung on it stays on.
 */
export function mergeBoxes(d: Design, aId: string, bId: string): MergeResult {
  if (aId === bId) return { error: 'Pick two different boxes.' }
  const placed = place(d)
  const A = placed.get(aId)
  const B = placed.get(bId)
  if (!A || !B || A.piece.kind !== 'box' || B.piece.kind !== 'box') return { error: 'Merge works on boxes.' }
  if (A.piece.parentId || B.piece.parentId) return { error: 'One of these is already merged into a piece. Merge the piece it belongs to.' }
  // the smaller one goes into the bigger one
  const vol = (pl: Placed) => (pl.piece as Box).w * (pl.piece as Box).h * (pl.piece as Box).l
  const orders: [Placed, Placed][] = vol(A) >= vol(B) ? [[A, B], [B, A]] : [[B, A], [A, B]]
  for (const [host, kid] of orders) {
    if (isShaped(kid.piece as Box)) continue
    // within an inch of lining up with an edge (or hanging over it): it slides flush first, so an L comes out square
    const near = contactOn(host, kid, 1)
    if (!near) continue
    const hb = host.piece as Box
    const f = faceAxes(near.face, hb.w, hb.h, hb.l)
    const su = catchEdge(near.u, near.w, f.du)
    const sv = catchEdge(near.v, near.h, f.dv)
    let dd = d
    let h2 = host
    let k2 = kid
    if (su !== near.u || sv !== near.v) {
      const shift = f.u.clone().multiplyScalar(su - near.u).add(f.v.clone().multiplyScalar(sv - near.v))
      dd = updatePiece(d, kid.piece.id, (p) => ({ ...p, pos: [r4(p.pos[0] + shift.x), r4(p.pos[1] + shift.y), r4(p.pos[2] + shift.z)] as [number, number, number] }))
      const pd = place(dd)
      h2 = pd.get(host.piece.id)!
      k2 = pd.get(kid.piece.id)!
    }
    const c = contactOn(h2, k2)
    if (c) return { design: mergeInto(dd, h2, k2, c), id: host.piece.id }
  }
  return {
    error:
      "The smaller box has to fit inside one face of the bigger one. Push/Pull it smaller (or the other bigger) so a whole side of it fits on a face, then merge.",
  }
}

function mergeInto(d: Design, host: Placed, kid: Placed, c: Contact): Design {
  const old = kid.piece as Box
  const { design: mounted, id: newId } = mountBox(d, host.piece.id, c.face)
  const hostNow = mounted.pieces.find((p) => p.id === host.piece.id) as Box
  const hole = hostNow.openings[hostNow.openings.length - 1]
  let next = updatePiece(mounted, host.piece.id, (p) => ({
    ...(p as Box),
    openings: (p as Box).openings.map((o) => (o.id === hole.id ? { ...o, u: c.u, v: c.v, profile: rect(c.w, c.h) } : o)),
  }))
  // the new box takes the old one's place: same id, so what hangs on it stays on
  const fresh = next.pieces.find((p) => p.id === newId) as Box
  const kidBox: Box = {
    ...fresh,
    id: old.id,
    w: c.w,
    l: c.h,
    h: r4(c.out + c.sink),
    sink: c.sink || undefined,
    name: old.name && old.name !== 'Box' ? old.name : fresh.name,
    gauge: old.gauge,
    qty: old.qty,
    notes: old.notes,
  }
  next = { ...next, pieces: next.pieces.filter((p) => p.id !== newId && p.id !== old.id).concat(kidBox) }
  // its openings move over to the same spots, on its faces as they're turned now
  const placedNext = place(next)
  const kp = placedNext.get(old.id)
  if (!kp) return next
  const M = boxMatrix(kp)
  const inv = M.clone().invert()
  const oldM = boxMatrix(kid)
  const moved: Opening[] = []
  for (const o of old.openings) {
    const of = faceAxes(o.face, old.w, old.h, old.l)
    const n = of.n.clone().transformDirection(oldM)
    // the side against the host goes away: the joint is there now
    if (n.dot(faceAxes(c.face, 1, 1, 1).n) < -0.9) continue
    const face = FACES.find((f) => faceAxes(f, 1, 1, 1).n.transformDirection(M).dot(n) > 0.9)
    if (!face) continue
    if (o.full) {
      moved.push({ ...o, face })
      continue
    }
    const nf = faceAxes(face, kidBox.w, kidBox.h, kidBox.l)
    const at = openingCenter(old, o).applyMatrix4(oldM).applyMatrix4(inv).sub(nf.center)
    const turned = Math.abs(of.u.clone().transformDirection(oldM).dot(nf.u.clone().transformDirection(M))) < 0.5
    const profile = turned && o.profile.shape === 'rect' ? rect(o.profile.h, o.profile.w) : o.profile
    moved.push({ ...o, face, u: r4(at.dot(nf.u)), v: r4(at.dot(nf.v)), profile })
  }
  return updatePiece(next, old.id, (p) => ({ ...(p as Box), openings: [(p as Box).openings[0], ...moved] }))
}
