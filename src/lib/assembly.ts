import * as THREE from 'three'
import { build, type Built, type Port } from './geometry'
import { faceName, inletProfile, newBox, newTransition, opening, rect, sameProfile, setInlet } from './defaults'
import { faceAxes } from './geometry'
import type { Box, Design, Face, Orient, Piece, Profile } from './types'

export interface Placed {
  piece: Piece
  built: Built
  /** Local -> world. */
  world: THREE.Matrix4
  /** Shop mark: 1, 2, 3... in list order. A box set into another box shares its mark: one piece for the shop. */
  mark: number
  /** The piece this one is made with (itself, or the box it's set into, all the way down). */
  root: string
  /** Inlet doesn't match the port it hangs on. */
  mismatch: Profile | null
}

function orientMatrix(o: Orient): THREE.Matrix4 {
  switch (o) {
    case 'forward':
      return new THREE.Matrix4()
    case 'up':
      return new THREE.Matrix4().makeRotationX(-Math.PI / 2)
    case 'down':
      return new THREE.Matrix4().makeRotationX(Math.PI / 2)
    case 'side':
      return new THREE.Matrix4().makeRotationY(Math.PI / 2)
  }
}

export function portOf(placed: Placed | undefined, key: string): Port | undefined {
  return placed?.built.ports.find((p) => p.key === key && p.dir === 'out')
}

/** Builds every piece and places it in the world, parents first. */
export function place(d: Design): Map<string, Placed> {
  const out = new Map<string, Placed>()
  const byId = new Map(d.pieces.map((p) => [p.id, p]))
  const byIdAll = new Map(d.pieces.map((p) => [p.id, p]))
  const rootOf = (p: Piece, seen = new Set<string>()): string => {
    const parent = p.parentId ? byIdAll.get(p.parentId) : undefined
    // a box in a field-cut hole ships loose: its own shop piece
    if (!parent || seen.has(p.id) || !isMounted(p, parent) || fieldCut(p, parent)) return p.id
    seen.add(p.id)
    return rootOf(parent, seen)
  }
  const roots = new Map(d.pieces.map((p) => [p.id, rootOf(p)]))
  const marks = new Map<string, number>()
  for (const p of d.pieces) if (roots.get(p.id) === p.id) marks.set(p.id, marks.size + 1)
  const visiting = new Set<string>()

  const visit = (p: Piece): Placed => {
    const done = out.get(p.id)
    if (done) return done
    visiting.add(p.id)
    const built = build(p)
    let world: THREE.Matrix4
    let mismatch: Profile | null = null
    const parent = p.parentId ? byId.get(p.parentId) : undefined
    const parentPlaced = parent && !visiting.has(parent.id) ? visit(parent) : undefined
    const port = portOf(parentPlaced, p.parentPort)
    if (parentPlaced && port) {
      world = parentPlaced.world
        .clone()
        .multiply(port.matrix)
        .multiply(new THREE.Matrix4().makeTranslation(0, 0, -(p.sink ?? 0)))
        .multiply(new THREE.Matrix4().makeRotationZ((p.roll * Math.PI) / 180))
      if (!sameProfile(port.profile, inletProfile(p))) mismatch = port.profile
    } else {
      // A box on its own sits square in the world, centered on pos.
      world = new THREE.Matrix4().makeTranslation(p.pos[0], p.pos[1], p.pos[2])
      if (p.kind !== 'box') world.multiply(orientMatrix(p.orient))
    }
    const root = roots.get(p.id) ?? p.id
    const placed: Placed = { piece: p, built, world, mark: marks.get(root) ?? 0, root, mismatch }
    out.set(p.id, placed)
    visiting.delete(p.id)
    return placed
  }

  for (const p of d.pieces) visit(p)
  return out
}

export function openPorts(d: Design, placed: Map<string, Placed>): { pieceId: string; port: Port }[] {
  const used = new Set(d.pieces.filter((p) => p.parentId).map((p) => `${p.parentId}:${p.parentPort}`))
  const out: { pieceId: string; port: Port }[] = []
  for (const pl of placed.values())
    for (const port of pl.built.ports)
      if (port.dir === 'out' && !used.has(`${pl.piece.id}:${port.key}`)) out.push({ pieceId: pl.piece.id, port })
  return out
}

export interface Target {
  pieceId: string
  port: string
}

/**
 * Adds a piece. With a target port the piece hangs on it; if its inlet is
 * a different size or shape, a transition goes in between automatically.
 * Returns the new design and the id of the piece that was asked for.
 */
export function addPiece(d: Design, piece: Piece, target: Target | null, keepSize = false): { design: Design; id: string } {
  const placed = place(d)
  if (!target) {
    const all = bounds(placed)
    const root = { ...piece, parentId: null, pos: [0, 0, 0] as [number, number, number] }
    const own = bounds(place({ ...d, pieces: [root] }))
    const x = all.isEmpty() ? 0 : all.max.x + 24 - own.min.x
    const y = (all.isEmpty() ? 0 : all.min.y) - own.min.y
    const z = all.isEmpty() ? 0 : (all.min.z + all.max.z) / 2 - (own.min.z + own.max.z) / 2
    return { design: { ...d, pieces: [...d.pieces, { ...root, pos: [x, y, z] }] }, id: piece.id }
  }
  const port = portOf(placed.get(target.pieceId), target.port)
  if (!port) return { design: d, id: piece.id }
  let p: Piece = { ...piece, parentId: target.pieceId, parentPort: target.port }
  if (!keepSize) p = setInlet(p, port.profile)
  const pieces = [...d.pieces]
  if (!sameProfile(port.profile, inletProfile(p))) {
    const t = { ...newTransition(port.profile, inletProfile(p)), parentId: target.pieceId, parentPort: target.port }
    pieces.push(t)
    p = { ...p, parentId: t.id, parentPort: 'out' }
  }
  pieces.push(p)
  return { design: { ...d, pieces }, id: p.id }
}

/** Puts a transition between a piece and the port it hangs on, sized to both. */
export function insertTransition(d: Design, id: string): Design {
  const placed = place(d)
  const pl = placed.get(id)
  if (!pl || !pl.piece.parentId) return d
  const port = portOf(placed.get(pl.piece.parentId), pl.piece.parentPort)
  if (!port) return d
  const t = { ...newTransition(port.profile, inletProfile(pl.piece)), parentId: pl.piece.parentId, parentPort: pl.piece.parentPort }
  const pieces = d.pieces.flatMap((p) => (p.id === id ? [t, { ...p, parentId: t.id, parentPort: 'out', roll: 0 }] : [p]))
  return { ...d, pieces }
}

/** Removes a piece and everything hanging off it. */
export function removePiece(d: Design, id: string): Design {
  const gone = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const p of d.pieces)
      if (p.parentId && gone.has(p.parentId) && !gone.has(p.id)) {
        gone.add(p.id)
        grew = true
      }
  }
  return { ...d, pieces: d.pieces.filter((p) => !gone.has(p.id)) }
}

/**
 * Puts a new box on a face of a box, joined: the big box gets a hole the
 * size of the small box's footprint, and the small box's joining face is open.
 */
export function mountBox(d: Design, parentId: string, face: Face): { design: Design; id: string } {
  const parent = d.pieces.find((p) => p.id === parentId)
  if (parent?.kind !== 'box') return { design: d, id: parentId }
  const f = faceAxes(face, parent.w, parent.h, parent.l)
  const w = Math.max(0.25, Math.min(12, f.du - 2))
  const l = Math.max(0.25, Math.min(12, f.dv - 2))
  const hole = opening({ face, u: 0, v: 0, profile: rect(w, l), collar: 0 })
  const child: Box = {
    ...newBox(w, 12, l),
    name: `Collar on ${faceName(face).toLowerCase()}`,
    parentId,
    parentPort: hole.id,
    roll: MOUNT_ROLL,
    openings: [opening({ face: 'bottom', u: 0, v: 0, profile: rect(1, 1), collar: 0, full: true })],
  }
  const pieces = d.pieces.map((p) => (p.id === parentId ? { ...parent, openings: [...parent.openings, hole] } : p))
  return { design: { ...d, pieces: [...pieces, child] }, id: child.id }
}

/** Turn that keeps a mounted box's own front facing the same way as the big box's front. */
export const MOUNT_ROLL = 180

/** A box set on another box: its open joining face, sized to the hole it sits in. */
/** The hole this piece sits in is cut in the field. */
export function fieldCut(p: Piece, parent: Piece | undefined): boolean {
  return parent?.kind === 'box' && !!parent.openings.find((o) => o.id === p.parentPort)?.field
}

export function isMounted(p: Piece, parent: Piece | undefined): p is Box {
  return p.kind === 'box' && parent?.kind === 'box' && !!p.openings[0]?.full
}

/** Holes under mounted boxes follow the boxes' footprints. */
export function syncJoins(d: Design): Design {
  const byId = new Map(d.pieces.map((p) => [p.id, p]))
  let changed = false
  const pieces = d.pieces.map((p) => {
    if (p.kind !== 'box') return p
    let openings = p.openings
    for (const c of d.pieces) {
      if (c.parentId !== p.id || !isMounted(c, byId.get(p.id))) continue
      const i = openings.findIndex((o) => o.id === c.parentPort && !o.full)
      if (i < 0) continue
      const ip = inletProfile(c)
      if (ip.shape !== 'rect') continue
      const turned = ((c.roll % 180) + 180) % 180 !== 0
      const prof = rect(turned ? ip.h : ip.w, turned ? ip.w : ip.h)
      const blank = !!c.openings[0].blank
      if (!sameProfile(openings[i].profile, prof) || openings[i].collar !== 0 || !!openings[i].blank !== blank) {
        openings = openings.map((o, j) => (j === i ? { ...o, profile: prof, collar: 0, blank } : o))
      }
    }
    if (openings === p.openings) return p
    changed = true
    return { ...p, openings }
  })
  return changed ? { ...d, pieces } : d
}

export function updatePiece(d: Design, id: string, fn: (p: Piece) => Piece): Design {
  let next: Design = syncJoins({ ...d, pieces: d.pieces.map((p) => (p.id === id ? fn(p) : p)) })
  // pieces hung on an opening that's gone go with it
  const box = next.pieces.find((p) => p.id === id)
  if (box?.kind === 'box') {
    const ports = new Set(box.openings.map((o) => o.id))
    for (const k of next.pieces.filter((p) => p.parentId === id && !ports.has(p.parentPort))) next = removePiece(next, k.id)
  }
  return next
}

/** Copies a piece (not what hangs on it) onto the same port or next to it. */
export function duplicatePiece(d: Design, id: string): { design: Design; id: string } {
  const p = d.pieces.find((x) => x.id === id)
  if (!p) return { design: d, id }
  const copy = { ...structuredClone(p), id: Math.random().toString(36).slice(2, 10), parentId: null }
  if (copy.kind === 'box') copy.openings = copy.openings.map((o) => ({ ...o, id: Math.random().toString(36).slice(2, 10) }))
  return addPiece(d, copy, null, true)
}

/** The shop's pieces: each root with the boxes set into it, host first, in mark order. */
export function shopPieces(placed: Map<string, Placed>): Placed[][] {
  const groups = new Map<string, Placed[]>()
  for (const pl of placed.values()) {
    const g = groups.get(pl.root) ?? []
    if (pl.root === pl.piece.id) g.unshift(pl)
    else g.push(pl)
    groups.set(pl.root, g)
  }
  return [...groups.values()].filter((g) => g[0].root === g[0].piece.id).sort((a, b) => a[0].mark - b[0].mark)
}

/** One piece's parts drawn together, in the host's own axes, for its shop drawing. */
export function mergedBuilt(group: Placed[]): Built {
  const host = group[0]
  if (group.length === 1) return host.built
  const toHost = host.world.clone().invert()
  const pos: number[] = []
  const sheet: number[] = []
  group.forEach((pl, k) => {
    const g = pl.built.geometry.clone().applyMatrix4(toHost.clone().multiply(pl.world))
    const a = g.getAttribute('position').array
    const s = g.getAttribute('sheet')
    for (let i = 0; i < a.length; i++) pos.push(a[i])
    for (let i = 0; i < a.length / 3; i++) sheet.push((s ? s.getX(i) : 0) + k * 10000)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('sheet', new THREE.Float32BufferAttribute(sheet, 1))
  return { geometry, ports: host.built.ports, drawing: host.built.drawing }
}

/** World bounding box of everything. */
export function bounds(placed: Map<string, Placed>): THREE.Box3 {
  const box = new THREE.Box3()
  for (const pl of placed.values()) {
    pl.built.geometry.computeBoundingBox()
    box.union(pl.built.geometry.boundingBox!.clone().applyMatrix4(pl.world))
  }
  return box
}
