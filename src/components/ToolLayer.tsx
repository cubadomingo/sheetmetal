import { useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { mountBox, updatePiece, type Placed } from '../lib/assembly'
import { mergeBoxes } from '../lib/merge'
import { boxMatrix, catchCenter, catchEdge, clampOpening, faceAt, onCutWall, reshapeBox, snap } from '../lib/boxedit'
import { opening, rect, round } from '../lib/defaults'
import { faceAxes } from '../lib/geometry'
import { dedupe, outlineOf, walls, type Pt2 } from '../lib/outline'
import {
  boxFromOutline,
  faceRect,
  grabAt,
  grabCenter,
  grabNormal,
  notchOut,
  parseTyped,
  penLength,
  penPoint,
  pullHeight,
  pushWall,
  rectFrom,
  rectOnFace,
  snapTo,
  topRectOutline,
  type FaceRect,
  type Grab,
  type Tool,
} from '../lib/tools'
import type { Box, Design, Face } from '../lib/types'
import { fmt } from '../lib/units'
import { Label, Lines } from './marks'

export type Phase = 'live' | 'final' | 'cancel'

/** What the measurement box at the bottom shows: what to do next, and the number you can type. */
export interface Status {
  hint: string
  label?: string
  value?: string
  /** Move tool carrying a piece: sliding on the floor or going up and down (buttons switch it) */
  moving?: 'floor' | 'up'
}

export interface ToolHooks {
  /** Typed into the measurement box and Enter: true if the tool used it. */
  typed: ((text: string) => boolean) | null
  /** Esc: true if the tool had something going to cancel. */
  cancel: (() => boolean) | null
  /** An arrow key: true if the tool used it. */
  arrow?: ((key: string) => boolean) | null
}

const BLUE = '#1d4f91'
const RED = '#c0392b'
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const inch = (x: number) => `${fmt(Math.abs(x))}"`

type Hit = { pl: Placed; point: THREE.Vector3; local: THREE.Vector3; M: THREE.Matrix4 }

type St =
  | { k: 'idle' }
  | { k: 'rect'; a: Pt2 }
  | { k: 'pen'; pts: Pt2[] }
  | { k: 'faceRect'; id: string; face: Face; a: [number, number]; hole: boolean }
  | { k: 'round'; id: string; face: Face; c: [number, number] }
  | { k: 'pullNew'; pts: Pt2[]; d: number }
  | { k: 'pullFace'; id: string; r: FaceRect; d: number }
  | { k: 'pull'; id: string; grab: Grab; base: Design; d: number; origin: THREE.Vector3; axis: THREE.Vector3 }
  | { k: 'mergeA'; id: string }
  /** Move tool on a box set into another: it slides along the face it sits on */
  | { k: 'slide'; hostId: string; holeId: string; base: Design; plane: THREE.Plane; M: THREE.Matrix4; face: Face; du: number; dv: number; u: number; v: number }
  | {
      k: 'move'
      id: string
      base: Design
      /** floor: slides on the floor from this point; up: lifts from this point, starting at dy0 */
      up: boolean
      from: THREE.Vector3
      dy0: number
      self: THREE.Box3
      others: THREE.Box3[]
      dx: number
      dy: number
      dz: number
    }
  | { k: 'said'; text: string }

const HINTS: Record<Tool, string> = {
  select: '',
  rect: 'Rectangle: click a corner on the floor (or on a box face), then click the opposite corner. Or type 48,36 and Enter.',
  pen: 'Pen: click each corner on the floor. Lines snap straight. Type a length and Enter for an exact side. Click the first dot (or Enter) to close it.',
  pull: 'Push/Pull: click a face of a box, move to push it in or pull it out, click to set. Or type how far and Enter.',
  hole: 'Rect hole: click a corner on a box face, then the opposite corner. Or type 14,8 and Enter.',
  round: 'Round hole: click the center on a box face, move out to size it, click to set. Or type the size and Enter.',
  move: 'Move: click a box (or any piece), slide it, click to set it down. It catches flush against other boxes.',
  merge: 'Merge: click one box, then the box it sits against. They become one piece for the shop.',
}

/** Points on a face (u, v) to world, through the box's axes. */
function faceToWorld(b: Box, M: THREE.Matrix4, face: Face, u: number, v: number, out = 0): THREE.Vector3 {
  const f = faceAxes(face, b.w, b.h, b.l)
  return f.center.clone().addScaledVector(f.u, u).addScaledVector(f.v, v).addScaledVector(f.n, out).applyMatrix4(M)
}

/** A closed loop as line segments (pairs). */
function loop(pts: THREE.Vector3[]): THREE.Vector3[] {
  return pts.flatMap((p, i) => [p, pts[(i + 1) % pts.length]])
}

/**
 * The drawing tools on the 3D view. Clicks draw (a click is press and let go
 * without moving); dragging still turns the view, so you can turn around
 * while you draw.
 */
export function ToolLayer({
  tool,
  design,
  placed,
  floorY,
  onDesign,
  onSelect,
  onStatus,
  onHooks,
}: {
  tool: Tool
  design: Design
  placed: Map<string, Placed>
  floorY: number
  onDesign: (next: Design, phase: Phase) => void
  onSelect: (id: string | null) => void
  onStatus: (s: Status | null) => void
  /** Hands the typed-number and Esc handlers up to whoever owns the measurement box. */
  onHooks: (h: ToolHooks) => void
}) {
  const { camera, gl, scene } = useThree()
  const [st, setSt] = useState<St>({ k: 'idle' })
  const [mouse, setMouse] = useState<{ floor: Pt2 | null; hit: Hit | null; ray: THREE.Ray | null }>({ floor: null, hit: null, ray: null })
  const stRef = useRef(st)
  const ctx = useRef({ design, placed, onDesign, onSelect, floorY })
  useLayoutEffect(() => {
    stRef.current = st
    ctx.current = { design, placed, onDesign, onSelect, floorY }
  })
  // a tool put down in the middle of a push/pull leaves the box as it was (a new tool mounts a new layer)
  useEffect(
    () => () => {
      const s = stRef.current
      if (s.k === 'pull' || s.k === 'move' || s.k === 'slide') ctx.current.onDesign(s.base, 'cancel')
    },
    [],
  )

  /** Corners of the boxes on their own, for snapping to (world x, z). */
  const corners = useMemo(() => {
    const out: Pt2[] = []
    for (const pl of placed.values()) {
      if (pl.piece.kind !== 'box' || pl.piece.parentId) continue
      const b = pl.piece
      for (const [x, z] of dedupe(outlineOf(b))) out.push([x + b.pos[0], z + b.pos[2]])
    }
    return out
  }, [placed])

  const snapFloor = (p: THREE.Vector3): Pt2 => {
    let x = snapTo(p.x)
    let z = snapTo(p.z)
    for (const c of corners) {
      if (Math.abs(c[0] - p.x) < 1.25 && Math.abs(c[1] - p.z) < 1.25) return c
      if (Math.abs(c[0] - p.x) < 0.75) x = c[0]
      if (Math.abs(c[1] - p.z) < 0.75) z = c[1]
    }
    return [x, z]
  }

  const castRay = (e: PointerEvent): { ray: THREE.Ray; hit: Hit | null; floor: Pt2 | null } => {
    const r = gl.domElement.getBoundingClientRect()
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    ndcNow.current.copy(ndc)
    const rc = new THREE.Raycaster()
    rc.setFromCamera(ndc, camera)
    const picks: THREE.Object3D[] = []
    scene.traverse((o) => {
      if (o.userData.pieceId) picks.push(o)
    })
    const hits = rc.intersectObjects(picks, false)
    let hit: Hit | null = null
    for (const h of hits) {
      const pl = ctx.current.placed.get(h.object.userData.pieceId as string)
      if (!pl) continue
      const M = boxMatrix(pl)
      hit = { pl, point: h.point.clone(), local: h.point.clone().applyMatrix4(M.clone().invert()), M }
      break
    }
    const fp = rc.ray.intersectPlane(new THREE.Plane(V(0, 1, 0), -ctx.current.floorY), new THREE.Vector3())
    return { ray: rc.ray.clone(), hit, floor: fp ? snapFloor(fp) : null }
  }

  /** The face of a box under the mouse, with the point on it in face coordinates (snapped 1/4"). */
  const faceUnder = (hit: Hit | null): { id: string; b: Box; face: Face; uv: [number, number] } | null => {
    if (!hit || hit.pl.piece.kind !== 'box') return null
    const b = hit.pl.piece
    if (onCutWall(b, hit.local)) return null
    const face = faceAt(b, hit.local)
    const f = faceAxes(face, b.w, b.h, b.l)
    const rel = hit.local.clone().sub(f.center)
    let u = snapTo(rel.dot(f.u), 0.25)
    let v = snapTo(rel.dot(f.v), 0.25)
    // the middle and the edges catch
    if (Math.abs(u) < 0.6) u = 0
    if (Math.abs(v) < 0.6) v = 0
    if (Math.abs(Math.abs(u) - f.du / 2) < 0.6) u = Math.sign(u) * (f.du / 2)
    if (Math.abs(Math.abs(v) - f.dv / 2) < 0.6) v = Math.sign(v) * (f.dv / 2)
    return { id: b.id, b, face, uv: [u, v] }
  }

  // where the mouse was (screen, -1..1) when the current pull started, and now
  const ndcNow = useRef(new THREE.Vector2())
  const pullFrom = useRef<THREE.Vector2 | null>(null)
  useLayoutEffect(() => {
    const pulling = st.k === 'pullNew' || st.k === 'pullFace' || st.k === 'pull'
    if (st.k === 'move') return
    if (!pulling) pullFrom.current = null
    else if (!pullFrom.current) pullFrom.current = ndcNow.current.clone()
  }, [st.k])

  /**
   * How far the mouse is along a line (origin, axis), snapped to 1/4". Looking
   * straight down the line (pulling up in the top view) there's no point on it
   * to read, so moving the mouse up the screen pulls instead.
   */
  const along = (ray: THREE.Ray, origin: THREE.Vector3, axis: THREE.Vector3): number => {
    const facing = ray.direction.dot(axis)
    if (Math.abs(facing) > 0.9) {
      const from = pullFrom.current ?? ndcNow.current
      const cam = camera as THREE.PerspectiveCamera
      const perNdc = camera.position.distanceTo(origin) * Math.tan(((cam.fov ?? 40) * Math.PI) / 360)
      return snapTo((ndcNow.current.y - from.y) * perNdc * (facing < 0 ? 1 : -1), 0.25)
    }
    const d = ray.direction.clone()
    const n = d.sub(axis.clone().multiplyScalar(d.dot(axis)))
    if (n.lengthSq() < 1e-8) return 0
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), origin)
    const p = ray.intersectPlane(plane, new THREE.Vector3())
    return p ? snapTo(p.sub(origin).dot(axis), 0.25) : 0
  }

  // ---- moving a whole piece on the floor

  /** The piece a part belongs to (a box merged on moves with the box it's on). */
  const rootOf = (des: Design, id: string): string => {
    const byId = new Map(des.pieces.map((p) => [p.id, p]))
    let p = byId.get(id)
    while (p?.parentId && byId.has(p.parentId)) p = byId.get(p.parentId)
    return p?.id ?? id
  }

  /** How much room each piece takes on the floor: its boxes' sides (not collars), and its fittings. */
  const pieceBounds = (des: Design, pl: Map<string, Placed>): Map<string, THREE.Box3> => {
    const out = new Map<string, THREE.Box3>()
    for (const p of pl.values()) {
      const r = rootOf(des, p.piece.id)
      let b: THREE.Box3
      if (p.piece.kind === 'box' && !p.piece.parentId) {
        const [x, y, z] = p.piece.pos
        b = new THREE.Box3(V(x - p.piece.w / 2, y - p.piece.h / 2, z - p.piece.l / 2), V(x + p.piece.w / 2, y + p.piece.h / 2, z + p.piece.l / 2))
      } else {
        p.built.geometry.computeBoundingBox()
        b = p.built.geometry.boundingBox!.clone().applyMatrix4(p.world)
      }
      const had = out.get(r)
      out.set(r, had ? had.union(b) : b)
    }
    return out
  }

  /** Where the mouse is on the floor, not snapped. */
  const floorAt = (ray: THREE.Ray) => ray.intersectPlane(new THREE.Plane(V(0, 1, 0), -ctx.current.floorY), new THREE.Vector3())

  /** A slide, snapped: a side within 1" of another piece's side catches on it (flush or lined up), else 1/2" steps. */
  const snapSlide = (s: Extract<St, { k: 'move' }>, dx: number, dz: number): [number, number] => {
    const catchOn = (lo: number, hi: number, d: number, key: 'x' | 'z') => {
      let best: number | null = null
      for (const o of s.others)
        for (const e of [lo + d, hi + d])
          for (const t of [o.min[key], o.max[key]]) if (Math.abs(t - e) < 1 && (best === null || Math.abs(t - e) < Math.abs(best))) best = t - e
      return best === null ? snapTo(d) : d + best
    }
    return [catchOn(s.self.min.x, s.self.max.x, dx, 'x'), catchOn(s.self.min.z, s.self.max.z, dz, 'z')]
  }

  /** A lift, snapped: its bottom or top within 1" of the ground or another piece's top or bottom catches there (to stack it). */
  const snapLift = (s: Extract<St, { k: 'move' }>, dy: number): number => {
    let best: number | null = null
    const targets = [0, ...s.others.flatMap((o) => [o.min.y, o.max.y])]
    for (const e of [s.self.min.y + dy, s.self.max.y + dy])
      for (const t of targets) if (Math.abs(t - e) < 1 && (best === null || Math.abs(t - e) < Math.abs(best))) best = t - e
    return best === null ? snapTo(dy, 0.25) : dy + best
  }

  /** Where a ray lands on a face of a box, in that face's own across/up. */
  const faceUv = (ray: THREE.Ray, plane: THREE.Plane, M: THREE.Matrix4, face: Face, b: Box): [number, number] | null => {
    const at = ray.intersectPlane(plane, new THREE.Vector3())
    if (!at) return null
    const f = faceAxes(face, b.w, b.h, b.l)
    const p = at.applyMatrix4(M.clone().invert()).sub(f.center)
    return [p.dot(f.u), p.dot(f.v)]
  }

  /** The set-in box moved to (u, v) on its face, kept inside the face. */
  const slidMount = (s: Extract<St, { k: 'slide' }>, u: number, v: number): Design =>
    updatePiece(s.base, s.hostId, (p) => {
      const b = p as Box
      return { ...b, openings: b.openings.map((o) => (o.id === s.holeId ? clampOpening(b, { ...o, u, v }, 0) : o)) }
    })

  const slid = (base: Design, id: string, dx: number, dz: number, dy = 0): Design =>
    updatePiece(base, id, (p) => ({ ...p, pos: [p.pos[0] + dx, p.pos[1] + dy, p.pos[2] + dz] as [number, number, number] }))

  /** Arrow up or down: move it up and down. Left or right: back to sliding on the floor. */
  const arrow = (key: string): boolean => {
    const s = stRef.current
    if (s.k !== 'move' || !mouse.ray) return false
    const up = key === 'ArrowUp' || key === 'ArrowDown'
    if (up === s.up) return true
    if (up) {
      pullFrom.current = ndcNow.current.clone()
      const from = floorAt(mouse.ray)?.add(V(0, s.dy, 0)) ?? s.from
      setSt({ ...s, up, from, dy0: s.dy })
    } else {
      const at = floorAt(mouse.ray)
      setSt({ ...s, up, from: at ? at.sub(V(s.dx, 0, s.dz)) : s.from })
    }
    return true
  }

  // ---- what a finished action does to the design

  const finishNew = (pts: Pt2[], h: number) => {
    if (h < 0.25) return
    setSt({ k: 'idle' })
    const b = boxFromOutline(pts, ctx.current.floorY, h)
    ctx.current.onDesign({ ...ctx.current.design, pieces: [...ctx.current.design.pieces, b] }, 'final')
    ctx.current.onSelect(b.id)
  }

  /** A rectangle on a face pulled out: a box merged on (one piece). Pushed through the top: a notch. */
  const faceRectDesign = (id: string, r: FaceRect, d: number): Design | null => {
    const des = ctx.current.design
    const host = des.pieces.find((p) => p.id === id)
    if (!host || host.kind !== 'box') return null
    if (d > 0) {
      const { design: next, id: kidId } = mountBox(des, id, r.face)
      const hostNext = next.pieces.find((p) => p.id === id) as Box
      const hole = hostNext.openings[hostNext.openings.length - 1]
      let out = updatePiece(next, id, (p) => ({ ...(p as Box), openings: (p as Box).openings.map((o) => (o.id === hole.id ? { ...o, u: r.u, v: r.v, profile: rect(r.w, r.h) } : o)) }))
      out = updatePiece(out, kidId, (p) => ({ ...(p as Box), w: r.w, l: r.h, h: d, name: `Box on the ${r.face}` }))
      return out
    }
    if (d < 0 && r.face === 'top' && !host.parentId) {
      const cut = notchOut(host, topRectOutline(r))
      if (!cut) return null
      const pl = ctx.current.placed.get(id)
      if (!pl) return null
      return updatePiece(des, id, (p) => reshapeBox(p as Box, boxMatrix(pl), cut))
    }
    return null
  }

  /** A box face pushed or pulled d: the box as it would be. */
  const pullDesign = (base: Design, id: string, grab: Grab, d: number): Design | null => {
    const pl = place1(base, id, ctx.current.placed)
    if (!pl || pl.piece.kind !== 'box') return null
    const b = pl.piece
    if (!b.parentId) {
      if (grab.kind === 'wall') {
        const pts = pushWall(b, grab.i, d)
        if (!pts) return null
        return updatePiece(base, id, (p) => reshapeBox(p as Box, boxMatrix(pl), pts))
      }
      const hh = pullHeight(b, grab.kind, d)
      if (!hh) return null
      return updatePiece(base, id, (p) => {
        const nb = { ...(p as Box), h: hh.h, pos: [b.pos[0], b.pos[1] + hh.dy, b.pos[2]] as [number, number, number] }
        return { ...nb, openings: nb.openings.map((o) => clampOpening(nb, o)) }
      })
    }
    // a box merged on another: it grows out from its joint
    const host = ctx.current.placed.get(b.parentId)
    if (!host || host.piece.kind !== 'box') return null
    const hb = host.piece
    const hole = hb.openings.find((o) => o.id === b.parentPort)
    if (grab.kind === 'top') {
      const h = b.h + d
      if (h - (b.sink ?? 0) < 0.25) return null
      return updatePiece(base, id, (p) => ({ ...(p as Box), h }))
    }
    if (grab.kind === 'bottom' || !hole || !grab.face) return null
    const key = grab.face === 'left' || grab.face === 'right' ? 'w' : 'l'
    const size = b[key] + d
    if (size < 0.25) return null
    // the side moves, the other side stays: the hole's middle moves half as far
    const dir = grabNormal(b, grab).transformDirection(boxMatrix(pl)).transformDirection(boxMatrix(host).invert())
    const f = faceAxes(hole.face, hb.w, hb.h, hb.l)
    const du = (dir.dot(f.u) * d) / 2
    const dv = (dir.dot(f.v) * d) / 2
    let out = updatePiece(base, hb.id, (p) => ({ ...(p as Box), openings: (p as Box).openings.map((o) => (o.id === hole.id ? { ...o, u: o.u + du, v: o.v + dv } : o)) }))
    out = updatePiece(out, id, (p) => ({ ...(p as Box), [key]: size }))
    return out
  }

  const finishHole = (id: string, face: Face, u: number, v: number, prof: ReturnType<typeof rect> | ReturnType<typeof round>) => {
    const des = ctx.current.design
    const b = des.pieces.find((p) => p.id === id)
    if (!b || b.kind !== 'box') return
    const o = clampOpening(b, opening({ face, u, v, profile: prof, collar: 2 }))
    ctx.current.onDesign(
      updatePiece(des, id, (p) => ({ ...(p as Box), openings: [...(p as Box).openings, o] })),
      'final',
    )
    ctx.current.onSelect(id)
  }

  // ---- clicks and moves

  const click = (hit: Hit | null, floor: Pt2 | null, ray: THREE.Ray) => {
    const s = stRef.current
    const fu = faceUnder(hit)
    switch (tool) {
      case 'rect': {
        if (s.k === 'idle') {
          if (fu) setSt({ k: 'faceRect', id: fu.id, face: fu.face, a: fu.uv, hole: false })
          else if (floor) setSt({ k: 'rect', a: floor })
        } else if (s.k === 'rect' && floor) {
          const pts = rectFrom(s.a, floor)
          if (pts[1][0] - pts[0][0] >= 0.25 && pts[2][1] - pts[1][1] >= 0.25) setSt({ k: 'pullNew', pts, d: 0 })
        } else if (s.k === 'faceRect' && fu && fu.id === s.id && fu.face === s.face) {
          const r = faceRect(s.face, s.a, fu.uv)
          if (rectOnFace(fu.b, r)) setSt({ k: 'pullFace', id: s.id, r, d: 0 })
        } else if (s.k === 'pullNew') finishNew(s.pts, s.d)
        else if (s.k === 'pullFace') commitFace(s)
        break
      }
      case 'pen': {
        if (s.k === 'idle' && floor) setSt({ k: 'pen', pts: [floor] })
        else if (s.k === 'pen' && floor) {
          const p = penPoint(s.pts[s.pts.length - 1], floor).pt
          const first = s.pts[0]
          if (s.pts.length >= 3 && Math.hypot(p[0] - first[0], p[1] - first[1]) < 1.5) closePen(s.pts)
          else if (Math.hypot(p[0] - s.pts[s.pts.length - 1][0], p[1] - s.pts[s.pts.length - 1][1]) >= 0.25) setSt({ k: 'pen', pts: [...s.pts, p] })
        } else if (s.k === 'pullNew') finishNew(s.pts, s.d)
        break
      }
      case 'pull': {
        if (s.k === 'idle') {
          if (!hit || hit.pl.piece.kind !== 'box') return
          const b = hit.pl.piece
          const grab = grabAt(b, hit.local)
          if (b.parentId && grab.kind === 'bottom') return
          const origin = grabCenter(b, grab).applyMatrix4(hit.M)
          const axis = grabNormal(b, grab).transformDirection(hit.M)
          setSt({ k: 'pull', id: b.id, grab, base: ctx.current.design, d: 0, origin, axis })
          ctx.current.onSelect(b.id)
        } else if (s.k === 'pull') {
          const next = pullDesign(s.base, s.id, s.grab, s.d)
          ctx.current.onDesign(next ?? s.base, next ? 'final' : 'cancel')
          setSt({ k: 'idle' })
        }
        break
      }
      case 'hole': {
        if (s.k === 'idle' && fu) setSt({ k: 'faceRect', id: fu.id, face: fu.face, a: fu.uv, hole: true })
        else if (s.k === 'faceRect' && fu && fu.id === s.id && fu.face === s.face) {
          const r = faceRect(s.face, s.a, fu.uv)
          if (r.w >= 0.5 && r.h >= 0.5) {
            finishHole(s.id, s.face, r.u, r.v, rect(r.w, r.h))
            setSt({ k: 'idle' })
          }
        }
        break
      }
      case 'move': {
        if (s.k === 'slide') {
          ctx.current.onDesign(slidMount(s, s.u, s.v), 'final')
          setSt({ k: 'idle' })
          return
        }
        // a box set into another slides along that face; the piece itself moves as a whole
        const kid = hit?.pl.piece
        const hostPl = kid?.kind === 'box' && kid.parentId && kid.openings[0]?.full ? ctx.current.placed.get(kid.parentId) : undefined
        if (kid && hostPl?.piece.kind === 'box' && s.k !== 'move') {
          const host = hostPl.piece
          const hole = host.openings.find((o) => o.id === kid.parentPort)
          if (hole) {
            const M = boxMatrix(hostPl)
            const f = faceAxes(hole.face, host.w, host.h, host.l)
            const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(f.n.clone().transformDirection(M), f.center.clone().applyMatrix4(M))
            const uv = faceUv(ray, plane, M, hole.face, host)
            if (uv) {
              setSt({ k: 'slide', hostId: host.id, holeId: hole.id, base: ctx.current.design, plane, M, face: hole.face, du: hole.u - uv[0], dv: hole.v - uv[1], u: hole.u, v: hole.v })
              ctx.current.onSelect(kid.id)
              return
            }
          }
        }
        if (s.k === 'move') {
          ctx.current.onDesign(slid(s.base, s.id, s.dx, s.dz, s.dy), 'final')
          setSt({ k: 'idle' })
          return
        }
        if (!hit) return
        const from = floorAt(ray)
        if (!from) return
        const des = ctx.current.design
        const id = rootOf(des, hit.pl.piece.id)
        const all = pieceBounds(des, ctx.current.placed)
        const self = all.get(id)
        if (!self) return
        all.delete(id)
        setSt({ k: 'move', id, base: des, up: false, from, dy0: 0, self, others: [...all.values()], dx: 0, dy: 0, dz: 0 })
        ctx.current.onSelect(id)
        break
      }
      case 'merge': {
        const id = hit?.pl.piece.kind === 'box' ? hit.pl.piece.id : null
        if (!id) return
        if (s.k !== 'mergeA') {
          setSt({ k: 'mergeA', id })
          ctx.current.onSelect(id)
          return
        }
        if (id === s.id) return
        const r = mergeBoxes(ctx.current.design, s.id, id)
        if ('error' in r) {
          setSt({ k: 'said', text: r.error })
          return
        }
        ctx.current.onDesign(r.design, 'final')
        ctx.current.onSelect(r.id)
        setSt({ k: 'said', text: 'Merged: one piece now. Pick two more, or Space to select.' })
        break
      }
      case 'round': {
        if (s.k === 'idle' && fu) setSt({ k: 'round', id: fu.id, face: fu.face, c: fu.uv })
        else if (s.k === 'round' && fu && fu.id === s.id && fu.face === s.face) {
          const d = roundSize(s.c, fu.uv)
          finishHole(s.id, s.face, s.c[0], s.c[1], round(d))
          setSt({ k: 'idle' })
        }
        break
      }
    }
  }

  const closePen = (pts: Pt2[]) => {
    if (pts.length < 3) return
    setSt({ k: 'pullNew', pts, d: 0 })
  }

  const commitFace = (s: Extract<St, { k: 'pullFace' }>) => {
    const next = faceRectDesign(s.id, s.r, s.d)
    if (!next) return
    ctx.current.onDesign(next, 'final')
    setSt({ k: 'idle' })
  }

  const move = (hit: Hit | null, floor: Pt2 | null, ray: THREE.Ray) => {
    setMouse({ hit, floor, ray })
    const s = stRef.current
    if (s.k === 'pullNew') {
      const c = centerOf(s.pts)
      const d = Math.max(0, along(ray, V(c[0], ctx.current.floorY, c[1]), V(0, 1, 0)))
      if (d !== s.d) setSt({ ...s, d })
    } else if (s.k === 'pullFace') {
      const pl = ctx.current.placed.get(s.id)
      if (!pl || pl.piece.kind !== 'box') return
      const M = boxMatrix(pl)
      const origin = faceToWorld(pl.piece, M, s.r.face, s.r.u, s.r.v)
      const axis = faceAxes(s.r.face, pl.piece.w, pl.piece.h, pl.piece.l).n.transformDirection(M)
      let d = along(ray, origin, axis)
      // pushing into the top goes all the way through: a notch
      if (d < 0) d = s.r.face === 'top' && !pl.piece.parentId ? -pl.piece.h : 0
      if (d !== s.d) setSt({ ...s, d })
    } else if (s.k === 'slide') {
      const host = s.base.pieces.find((p) => p.id === s.hostId) as Box | undefined
      const hole = host?.openings.find((o) => o.id === s.holeId)
      const uv = host && faceUv(ray, s.plane, s.M, s.face, host)
      if (!host || !hole || !uv) return
      // it catches flush with the face's edges and on its center lines
      const f = faceAxes(s.face, host.w, host.h, host.l)
      const [pw, ph] = hole.profile.shape === 'rect' ? [hole.profile.w, hole.profile.h] : [hole.profile.d, hole.profile.d]
      const u = catchCenter(catchEdge(snap(uv[0] + s.du), pw, f.du, 0.75), f.du)
      const v = catchCenter(catchEdge(snap(uv[1] + s.dv), ph, f.dv, 0.75), f.dv)
      if (u !== s.u || v !== s.v) {
        ctx.current.onDesign(slidMount(s, u, v), 'live')
        setSt({ ...s, u, v })
      }
    } else if (s.k === 'move' && s.up) {
      const dy = snapLift(s, s.dy0 + along(ray, s.from, V(0, 1, 0)))
      if (dy !== s.dy) {
        ctx.current.onDesign(slid(s.base, s.id, s.dx, s.dz, dy), 'live')
        setSt({ ...s, dy })
      }
    } else if (s.k === 'move') {
      const at = floorAt(ray)
      if (!at) return
      const [dx, dz] = snapSlide(s, at.x - s.from.x, at.z - s.from.z)
      if (dx !== s.dx || dz !== s.dz) {
        ctx.current.onDesign(slid(s.base, s.id, dx, dz, s.dy), 'live')
        setSt({ ...s, dx, dz })
      }
    } else if (s.k === 'pull') {
      const d = along(ray, s.origin, s.axis)
      if (d !== s.d) {
        const next = pullDesign(s.base, s.id, s.grab, d)
        if (next) {
          ctx.current.onDesign(next, 'live')
          setSt({ ...s, d })
        }
      }
    }
  }

  // ---- typed numbers and Esc

  const typed = (text: string): boolean => {
    const s0 = stRef.current
    // Enter with nothing typed closes the pen outline
    if (!text.trim() && s0.k === 'pen') {
      closePen(s0.pts)
      return true
    }
    const nums = parseTyped(text)
    if (!nums) return false
    const s = stRef.current
    if (s.k === 'rect' && nums.length >= 2) {
      // from the first corner, toward where the mouse is
      const m = mouse.floor ?? [s.a[0] + 1, s.a[1] + 1]
      const sx = m[0] >= s.a[0] ? 1 : -1
      const sz = m[1] >= s.a[1] ? 1 : -1
      setSt({ k: 'pullNew', pts: rectFrom(s.a, [s.a[0] + sx * nums[0], s.a[1] + sz * nums[1]]), d: 0 })
      return true
    }
    if (s.k === 'faceRect' && nums.length >= 2) {
      const m = faceUnder(mouse.hit)
      const sx = m && m.uv[0] < s.a[0] ? -1 : 1
      const sy = m && m.uv[1] < s.a[1] ? -1 : 1
      const r = faceRect(s.face, s.a, [s.a[0] + sx * nums[0], s.a[1] + sy * nums[1]])
      if (s.hole) {
        finishHole(s.id, s.face, r.u, r.v, rect(r.w, r.h))
        setSt({ k: 'idle' })
      } else setSt({ k: 'pullFace', id: s.id, r, d: 0 })
      return true
    }
    if (s.k === 'pen' && nums.length === 1 && mouse.floor) {
      const last = s.pts[s.pts.length - 1]
      const toward = penPoint(last, mouse.floor).pt
      setSt({ k: 'pen', pts: [...s.pts, penLength(last, toward, nums[0])] })
      return true
    }
    if (s.k === 'pullNew' && nums.length === 1) {
      finishNew(s.pts, nums[0])
      setSt({ k: 'idle' })
      return true
    }
    if (s.k === 'pullFace' && nums.length === 1) {
      const pl = ctx.current.placed.get(s.id)
      const d = nums[0] < 0 && pl?.piece.kind === 'box' ? -pl.piece.h : nums[0]
      commitFace({ ...s, d })
      return true
    }
    if (s.k === 'pull' && nums.length === 1) {
      // typed: how far, out the way the mouse is going (in when it's pushing in)
      const d = (s.d < 0 ? -1 : 1) * Math.abs(nums[0])
      const next = pullDesign(s.base, s.id, s.grab, d)
      if (!next) return false
      ctx.current.onDesign(next, 'final')
      setSt({ k: 'idle' })
      return true
    }
    if (s.k === 'move' && s.up) {
      // up: that far up from where it started (a minus sign for down)
      ctx.current.onDesign(slid(s.base, s.id, s.dx, s.dz, nums[0]), 'final')
      setSt({ k: 'idle' })
      return true
    }
    if (s.k === 'move') {
      // one number: that far the way it's going (straight along the bigger move); two: right, toward the front
      let dx = nums[0]
      let dz = nums[1] ?? 0
      if (nums.length === 1) {
        const along = Math.abs(s.dx) >= Math.abs(s.dz)
        dx = along ? Math.sign(s.dx || 1) * nums[0] : 0
        dz = along ? 0 : Math.sign(s.dz) * nums[0]
      }
      ctx.current.onDesign(slid(s.base, s.id, dx, dz, s.dy), 'final')
      setSt({ k: 'idle' })
      return true
    }
    if (s.k === 'round' && nums.length === 1) {
      finishHole(s.id, s.face, s.c[0], s.c[1], round(nums[0]))
      setSt({ k: 'idle' })
      return true
    }
    return false
  }
  const cancel = (): boolean => {
    const s = stRef.current
    if (s.k === 'idle') return false
    if (s.k === 'pull' || s.k === 'move' || s.k === 'slide') ctx.current.onDesign(s.base, 'cancel')
    setSt({ k: 'idle' })
    return true
  }
  useEffect(() => onHooks({ typed, cancel, arrow }))

  // ---- pointer events on the canvas

  useEffect(() => {
    if (tool === 'select') return
    const el = gl.domElement
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY }
    }
    const onUp = (e: PointerEvent) => {
      if (e.button !== 0 || !down) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      if (moved > 5) return
      const r = castRay(e)
      click(r.hit, r.floor, r.ray)
    }
    const onMove = (e: PointerEvent) => {
      if (e.buttons) return
      const r = castRay(e)
      move(r.hit, r.floor, r.ray)
    }
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointermove', onMove)
    document.body.classList.add('drawing')
    return () => {
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointermove', onMove)
      document.body.classList.remove('drawing')
    }
  })

  // ---- the status line and the number in the measurement box

  const status = useMemo((): Status | null => {
    if (tool === 'select') return null
    const hint = HINTS[tool]
    const s = st
    if (s.k === 'rect' && mouse.floor) {
      const [x0, x1] = [s.a[0], mouse.floor[0]]
      const [z0, z1] = [s.a[1], mouse.floor[1]]
      return { hint: 'Click the opposite corner, or type width,depth and Enter.', label: 'Size', value: `${fmt(Math.abs(x1 - x0))}, ${fmt(Math.abs(z1 - z0))}` }
    }
    if (s.k === 'faceRect') {
      const m = faceUnder(mouse.hit)
      const r = m && m.id === s.id && m.face === s.face ? faceRect(s.face, s.a, m.uv) : null
      return { hint: s.hole ? 'Click the opposite corner of the hole, or type its size (14,8) and Enter.' : 'Click the opposite corner, or type its size and Enter. Then pull it out to merge a box on.', label: 'Size', value: r ? `${fmt(r.w)}, ${fmt(r.h)}` : '' }
    }
    if (s.k === 'pen') {
      const last = s.pts[s.pts.length - 1]
      const p = mouse.floor ? penPoint(last, mouse.floor).pt : last
      return { hint: s.pts.length >= 3 ? 'Click the next corner. Click the first dot (or Enter) to close it.' : 'Click the next corner. Type a length and Enter for an exact side.', label: 'Length', value: fmt(Math.hypot(p[0] - last[0], p[1] - last[1])) }
    }
    if (s.k === 'pullNew') return { hint: 'Move up to pull it into a box, click to set. Or type the height and Enter.', label: 'Height', value: fmt(s.d) }
    if (s.k === 'pullFace')
      return s.d < 0
        ? { hint: 'Pushed through the top: this cuts a notch out. Click to cut it.', label: 'Notch', value: 'through' }
        : { hint: 'Move out to pull a box out of the face (one piece with it), click to set. Or type how far and Enter.', label: 'Out', value: fmt(s.d) }
    if (s.k === 'pull') return { hint: 'Move to push it in or pull it out, click to set. Or type how far and Enter. Esc cancels.', label: s.d < 0 ? 'In' : 'Out', value: fmt(Math.abs(s.d)) }
    if (s.k === 'move' && s.up)
      return {
        hint: `Moving up and down: move the mouse up or down, click to set it. It catches on the floor and on top of other boxes. Type how far up (-6 for down) and Enter.`,
        label: s.dy < 0 ? 'Down' : 'Up',
        value: fmt(Math.abs(s.dy)),
        moving: 'up',
      }
    if (s.k === 'move') {
      const way = [s.dx ? `${inch(s.dx)} ${s.dx > 0 ? 'right' : 'left'}` : '', s.dz ? `${inch(s.dz)} ${s.dz > 0 ? 'to the front' : 'back'}` : ''].filter(Boolean).join(', ')
      return { hint: `Click to set it down${way ? ` (${way})` : ''}. Sides catch flush on other boxes. Or type how far and Enter. Esc puts it back.`, label: 'Move', value: fmt(Math.hypot(s.dx, s.dz)), moving: 'floor' }
    }
    if (s.k === 'slide') return { hint: 'Sliding it along the face it sits on: it catches flush with the edges and on center. Click to set it. Esc puts it back.' }
    if (s.k === 'mergeA') return { hint: 'Now click the box it sits against. Esc to pick again.' }
    if (s.k === 'said') return { hint: s.text }
    if (s.k === 'round') {
      const m = faceUnder(mouse.hit)
      return { hint: 'Move out to size it, click to set. Or type the size and Enter.', label: 'Size', value: m && m.id === s.id ? `${roundSize(s.c, m.uv)} round` : '' }
    }
    return { hint }
  }, [tool, st, mouse])
  const statusKey = JSON.stringify(status)
  useEffect(() => {
    onStatus(status)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusKey])
  useEffect(() => () => onStatus(null), [onStatus])

  // ---- what's drawn while you work

  const y = floorY + 0.03
  const draw: React.ReactNode[] = []
  const floorLoop = (pts: Pt2[]) => loop(pts.map(([x, z]) => V(x, y, z)))
  const sideLabels = (pts: Pt2[], key: string) =>
    pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length]
      const len = Math.hypot(q[0] - p[0], q[1] - p[1])
      if (len < 0.25) return null
      return <Label key={`${key}${i}`} text={inch(len)} position={V((p[0] + q[0]) / 2, y + 0.5, (p[1] + q[1]) / 2)} bg="#ffffffee" fg={BLUE} size={0.026} />
    })

  if (st.k === 'rect' && mouse.floor) {
    const pts = rectFrom(st.a, mouse.floor)
    draw.push(<Lines key="r" pts={floorLoop(pts)} color={BLUE} onTop />, <Fill key="rf" pts={pts} y={y} />, ...sideLabels(pts, 'rl').slice(0, 2))
  }
  if (st.k === 'pen') {
    const last = st.pts[st.pts.length - 1]
    const p = mouse.floor ? penPoint(last, mouse.floor) : { pt: last, locked: null }
    const pts3 = st.pts.map(([x, z]) => V(x, y, z))
    const segs = pts3.slice(1).flatMap((q, i) => [pts3[i], q])
    const cur = V(p.pt[0], y, p.pt[1])
    draw.push(
      <Lines key="p" pts={[...segs, pts3[pts3.length - 1], cur]} color={p.locked ? '#22a559' : BLUE} onTop />,
      <Dotm key="p0" at={pts3[0]} color={st.pts.length >= 3 ? '#22a559' : BLUE} />,
      <Label key="pl" text={inch(Math.hypot(p.pt[0] - last[0], p.pt[1] - last[1]))} position={cur.clone().add(V(0, 1.5, 0))} bg="#ffffffee" fg={BLUE} size={0.026} />,
      ...sideLabels(st.pts.length > 1 ? st.pts : [], 'ps').slice(0, -1),
    )
  }
  if (st.k === 'pullNew') {
    draw.push(<Extrusion key="x" pts={st.pts} y={floorY} h={Math.max(0.05, st.d)} />, ...sideLabels(st.pts, 'xl'))
    const c = centerOf(st.pts)
    draw.push(<Label key="xh" text={`${inch(st.d)} tall`} position={V(c[0], floorY + st.d + 2, c[1])} bg={BLUE} fg="#fff" size={0.03} />)
  }
  const onFace = (id: string) => {
    const pl = placed.get(id)
    return pl && pl.piece.kind === 'box' ? { b: pl.piece, M: boxMatrix(pl) } : null
  }
  if (st.k === 'faceRect') {
    const f = onFace(st.id)
    const m = faceUnder(mouse.hit)
    if (f && m && m.id === st.id && m.face === st.face) {
      const r = faceRect(st.face, st.a, m.uv)
      const pts = [
        [r.u - r.w / 2, r.v - r.h / 2],
        [r.u + r.w / 2, r.v - r.h / 2],
        [r.u + r.w / 2, r.v + r.h / 2],
        [r.u - r.w / 2, r.v + r.h / 2],
      ].map(([u, v]) => faceToWorld(f.b, f.M, st.face, u, v, 0.05))
      draw.push(
        <Lines key="fr" pts={loop(pts)} color={st.hole ? RED : BLUE} onTop />,
        <Label key="frl" text={`${fmt(r.w)} x ${fmt(r.h)}`} position={pts[2].clone().lerp(pts[0], 0.5)} bg="#ffffffee" fg={st.hole ? RED : BLUE} size={0.028} />,
      )
    }
  }
  if (st.k === 'pullFace') {
    const f = onFace(st.id)
    if (f) {
      const fa = faceAxes(st.r.face, f.b.w, f.b.h, f.b.l)
      const depth = st.d < 0 ? st.d : Math.max(0.05, st.d)
      const center = fa.center.clone().addScaledVector(fa.u, st.r.u).addScaledVector(fa.v, st.r.v).addScaledVector(fa.n, depth / 2)
      const m = f.M.clone().multiply(new THREE.Matrix4().makeBasis(fa.u, fa.v, fa.n).setPosition(center))
      draw.push(
        <mesh key="pf" matrixAutoUpdate={false} matrix={m} renderOrder={7}>
          <boxGeometry args={[st.r.w, st.r.h, Math.abs(depth)]} />
          <meshBasicMaterial color={st.d < 0 ? RED : BLUE} transparent opacity={0.35} depthTest={false} />
        </mesh>,
        <Label key="pfl" text={st.d < 0 ? 'notch' : `${inch(st.d)} out`} position={center.clone().addScaledVector(fa.n, Math.abs(depth) / 2 + 2).applyMatrix4(f.M)} bg={st.d < 0 ? RED : BLUE} fg="#fff" size={0.03} />,
      )
    }
  }
  if (st.k === 'round') {
    const f = onFace(st.id)
    const m = faceUnder(mouse.hit)
    if (f && m && m.id === st.id) {
      const d = roundSize(st.c, m.uv)
      const pts = Array.from({ length: 48 }, (_, i) => {
        const a = (i / 48) * Math.PI * 2
        return faceToWorld(f.b, f.M, st.face, st.c[0] + (Math.cos(a) * d) / 2, st.c[1] + (Math.sin(a) * d) / 2, 0.05)
      })
      draw.push(<Lines key="rd" pts={loop(pts)} color={RED} onTop />, <Label key="rdl" text={`${d}" round`} position={faceToWorld(f.b, f.M, st.face, st.c[0], st.c[1], 0.5)} bg="#ffffffee" fg={RED} size={0.028} />)
    }
  }
  if (st.k === 'pull') {
    const pl = placed.get(st.id)
    if (pl && pl.piece.kind === 'box') draw.push(<GrabOutline key="g" b={pl.piece} M={boxMatrix(pl)} grab={st.grab} />)
  }
  // what the mouse is over: the face push/pull would grab, the point a tool would start at
  if (st.k === 'idle' && tool === 'pull' && mouse.hit && mouse.hit.pl.piece.kind === 'box') {
    const b = mouse.hit.pl.piece
    const g = grabAt(b, mouse.hit.local)
    if (!(b.parentId && g.kind === 'bottom')) draw.push(<GrabOutline key="gh" b={b} M={mouse.hit.M} grab={g} />)
  }
  if (tool === 'move') {
    const moving = st.k === 'move' ? [...placed.values()].filter((p) => rootOf(design, p.piece.id) === st.id) : []
    moving.forEach((p) => draw.push(<BoxOutline key={'mv' + p.piece.id} pl={p} color={BLUE} />))
    if (st.k !== 'move' && mouse.hit) draw.push(<BoxOutline key="mvh" pl={mouse.hit.pl} color="#f08a00" />)
  } else if (tool === 'merge') {
    const picked = st.k === 'mergeA' ? placed.get(st.id) : undefined
    if (picked) draw.push(<BoxOutline key="ma" pl={picked} color={BLUE} />)
    if (mouse.hit && mouse.hit.pl.piece.kind === 'box' && mouse.hit.pl.piece.id !== picked?.piece.id) draw.push(<BoxOutline key="mh" pl={mouse.hit.pl} color="#f08a00" />)
  } else if (st.k === 'idle' && tool !== 'pull') {
    const fu = faceUnder(mouse.hit)
    if (fu) {
      const pl = placed.get(fu.id)
      if (pl) draw.push(<Dotm key="hd" at={faceToWorld(fu.b, boxMatrix(pl), fu.face, fu.uv[0], fu.uv[1], 0.05)} color={tool === 'hole' || tool === 'round' ? RED : BLUE} />)
    } else if (mouse.floor && (tool === 'rect' || tool === 'pen')) draw.push(<Dotm key="hf" at={V(mouse.floor[0], y, mouse.floor[1])} color={BLUE} />)
  }

  return <group>{draw}</group>
}

/** A piece placed again from a design (the live one can be a step behind while pulling). */
function place1(base: Design, id: string, placed: Map<string, Placed>): Placed | null {
  const p = base.pieces.find((x) => x.id === id)
  const pl = placed.get(id)
  if (!p || !pl) return null
  return p === pl.piece ? pl : { ...pl, piece: p }
}

function centerOf(pts: Pt2[]): Pt2 {
  const xs = pts.map((p) => p[0])
  const zs = pts.map((p) => p[1])
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]
}

/** A round hole's size from its center and a point on its edge: even inches, 4" and up. */
function roundSize(c: [number, number], p: [number, number]): number {
  const d = 2 * Math.hypot(p[0] - c[0], p[1] - c[1])
  return Math.max(4, Math.round(d / 2) * 2)
}

/** The outline of the part of a box a push/pull grabs. */
function GrabOutline({ b, M, grab }: { b: Box; M: THREE.Matrix4; grab: Grab }) {
  const pts = useMemo(() => {
    if (grab.kind === 'wall') {
      const w = walls(b)[grab.i]
      if (!w) return []
      return loop([V(w.a[0], -b.h / 2, w.a[1]), V(w.b[0], -b.h / 2, w.b[1]), V(w.b[0], b.h / 2, w.b[1]), V(w.a[0], b.h / 2, w.a[1])].map((p) => p.applyMatrix4(M)))
    }
    const yy = grab.kind === 'top' ? b.h / 2 : -b.h / 2
    return loop(dedupe(outlineOf(b)).map(([x, z]) => V(x, yy, z).applyMatrix4(M)))
  }, [b, M, grab])
  return <Lines pts={pts} color="#f08a00" onTop />
}

/** Every edge of a box, drawn over everything: picked for merging. */
function BoxOutline({ pl, color }: { pl: Placed; color: string }) {
  const g = useMemo(() => new THREE.EdgesGeometry(pl.built.geometry, 25), [pl.built])
  useEffect(() => () => g.dispose(), [g])
  return (
    <lineSegments geometry={g} matrixAutoUpdate={false} matrix={pl.world} renderOrder={9}>
      <lineBasicMaterial color={color} depthTest={false} transparent />
    </lineSegments>
  )
}

/** A flat outline on the floor, see-through blue. */
function Fill({ pts, y }: { pts: Pt2[]; y: number }) {
  const g = useMemo(() => {
    const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)))
    const geo = new THREE.ShapeGeometry(s)
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, y, 0)
    return geo
  }, [pts, y])
  useEffect(() => () => g.dispose(), [g])
  return (
    <mesh geometry={g} renderOrder={6}>
      <meshBasicMaterial color={BLUE} transparent opacity={0.18} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

/** An outline pulled up h from the floor, see-through blue: what you'll get. */
function Extrusion({ pts, y, h }: { pts: Pt2[]; y: number; h: number }) {
  const g = useMemo(() => {
    const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)))
    const geo = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false })
    geo.rotateX(-Math.PI / 2)
    geo.translate(0, y, 0)
    return geo
  }, [pts, y, h])
  const edges = useMemo(() => new THREE.EdgesGeometry(g), [g])
  useEffect(
    () => () => {
      g.dispose()
      edges.dispose()
    },
    [g, edges],
  )
  return (
    <group>
      <mesh geometry={g} renderOrder={6}>
        <meshStandardMaterial color="#9cc0ea" transparent opacity={0.55} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={BLUE} />
      </lineSegments>
    </group>
  )
}

/** A small dot that keeps its size on screen. */
function Dotm({ at, color }: { at: THREE.Vector3; color: string }) {
  const { camera } = useThree()
  const s = Math.max(0.15, camera.position.distanceTo(at) * 0.006)
  return (
    <mesh position={at} scale={s} renderOrder={9}>
      <sphereGeometry args={[1, 14, 10]} />
      <meshBasicMaterial color={color} depthTest={false} transparent />
    </mesh>
  )
}

