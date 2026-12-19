// A box set into another box is part of the same shop piece. These helpers
// describe it the way the shop sees it: an extension coming out of a face of
// the piece, sized on that face and by how far it sticks out, with its own
// sides named the way the piece's are (its "right side" is the piece's right).
import * as THREE from 'three'
import type { Placed } from './assembly'
import { boxMatrix, edgeGaps, FACES, type EdgeGaps } from './boxedit'
import { reach } from './drawing'
import { faceAxes } from './geometry'
import type { Box, Face, Opening } from './types'

export interface Extension {
  kid: Box
  parent: Box
  /** the hole in the parent it comes out of */
  hole: Opening
  /** the parent's face it comes out of */
  face: Face
  /** its footprint on that face: across and up the face, as the hole is laid out */
  across: number
  up: number
  /** how far it sticks out of the face, and how far it goes in */
  out: number
  sink: number
  /** where it sits on the face */
  gaps: EdgeGaps
  /** closed off from the piece (no hole between them) */
  closed: boolean
  /** its own face -> the way that face points on the piece */
  side: (f: Face) => Face
  /** its own face at the far end, opposite where it joins */
  end: Face
  /** which of its sizes runs which way on the piece: w, h, l -> the piece's face it points to */
  axisOf: Record<'w' | 'h' | 'l', Face>
}

const faceToward = (d: THREE.Vector3): Face => {
  let best: Face = 'front'
  let dot = -Infinity
  for (const f of FACES) {
    const t = faceAxes(f, 2, 2, 2).n.dot(d)
    if (t > dot) {
      dot = t
      best = f
    }
  }
  return best
}

/** The extension a box set into another makes, or null for anything else. */
export function extensionOf(kidPl: Placed, parentPl: Placed | undefined): Extension | null {
  const kid = kidPl.piece
  const parent = parentPl?.piece
  if (kid.kind !== 'box' || !parentPl || parent?.kind !== 'box' || kid.parentId !== parent.id) return null
  const hole = parent.openings.find((o) => o.id === kid.parentPort)
  const join = kid.openings[0]
  if (!hole || !join?.full) return null
  const toParent = parentPl.built.drawing.clone().multiply(parentPl.world.clone().invert())
  const m = toParent.clone().multiply(boxMatrix(kidPl))
  const side = (f: Face) => faceToward(faceAxes(f, 2, 2, 2).n.transformDirection(m))
  const r = reach(parent, toParent, kid, boxMatrix(kidPl), hole.face)
  const [across, up] = hole.profile.shape === 'rect' ? [hole.profile.w, hole.profile.h] : [hole.profile.d, hole.profile.d]
  const opposite: Record<Face, Face> = { front: 'back', back: 'front', left: 'right', right: 'left', top: 'bottom', bottom: 'top' }
  return {
    kid,
    parent,
    hole,
    face: hole.face,
    across,
    up,
    out: r.out,
    sink: r.sink,
    gaps: edgeGaps(parent, hole),
    closed: !!join.blank,
    side,
    end: opposite[join.face],
    axisOf: { w: side('right'), h: side('top'), l: side('front') },
  }
}

/** For the sizes of a box set into another: what to call each one on the piece. */
export function extensionSizeLabels(e: Extension): Record<'w' | 'h' | 'l', string> {
  const n = faceAxes(e.face, 2, 2, 2).n
  const name = (f: Face) =>
    Math.abs(faceAxes(f, 2, 2, 2).n.dot(n)) > 0.9 ? 'Sticks out' : f === 'left' || f === 'right' ? 'Width' : f === 'top' || f === 'bottom' ? 'Height' : 'Depth'
  return { w: name(e.axisOf.w), h: name(e.axisOf.h), l: name(e.axisOf.l) }
}
