import { Grid, OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { OrbitControls as OrbitImpl } from 'three/examples/jsm/controls/OrbitControls.js'
import { bounds, mergedBuilt, openPorts, shopPieces, type Placed, type Target } from '../lib/assembly'
import { MIN_SIZE, boxMatrix, clampOpening, faceAt, faceDim, FACES, layout, onCutWall, reshapeBox, snap, stretchBox } from '../lib/boxedit'
import { isValid, outlineOf, wallNormal, walls, wallSize, type Pt2 } from '../lib/outline'
import { extensionSize, profileText } from '../lib/defaults'
import { pieceLines } from '../lib/drawing'
import { extensionOf, extensionSizeLabels, type Extension } from '../lib/extension'
import { faceAxes, outline, type Port } from '../lib/geometry'
import type { Box, Design, Face, Profile } from '../lib/types'
import { fmt, fmtIn } from '../lib/units'

export interface ViewportApi {
  capture: () => string
  /** Frame everything; room > 1 leaves more space around it (for the size tags in a picture). */
  fit: (room?: number) => void
}

/** What "add an opening" will drop where you click: a size, or a whole open face. */
export type Placing = Profile | 'full' | null

interface Props {
  design: Design
  placed: Map<string, Placed>
  selected: string | null
  selOpening: string | null
  target: Target | null
  placing: Placing
  onSelect: (id: string | null, port?: string) => void
  onSelectOpening: (pieceId: string, openingId: string | null) => void
  selFace: Face | null
  onSelectFace: (pieceId: string, face: Face) => void
  /** Live box edit while dragging; final = mouse let go. */
  onEditBox: (id: string, box: Box, final: boolean) => void
  /** Shape editing on the selected box: its corners show as dots to drag. */
  shapeEdit: boolean
  selCorner: number | null
  onSelectCorner: (i: number | null) => void
  onPlace: (pieceId: string, face: Face, u: number, v: number) => void
  present: boolean
  /** Walls drawn see-through, to show what's inside (a box sunk into another). */
  xray: boolean
  showMarks: boolean
  showSizes: boolean
  apiRef: React.MutableRefObject<ViewportApi | null>
}

const METAL = '#c4cad0'
const BLUE = '#1d4f91'
const ORANGE = '#f08a00'
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

function PieceMesh({
  pl,
  selected,
  xray,
  onClick,
  onHover,
  drag,
  lines,
}: {
  pl: Placed
  selected: boolean
  xray: boolean
  /**
   * A piece with boxes set into it draws its lines once, for all of it (no
   * seam where they run flush): the piece passes them, each box set into it
   * passes null and shows its own lines only while selected.
   */
  lines?: THREE.BufferGeometry | null
  onClick: (e: ThreeEvent<MouseEvent>) => void
  onHover?: (e: ThreeEvent<PointerEvent> | null) => void
  drag?: ReturnType<typeof useDrag>
}) {
  const { geom, edges } = useMemo(() => {
    const g = toCreasedNormals(pl.built.geometry.clone(), (35 * Math.PI) / 180)
    return { geom: g, edges: new THREE.EdgesGeometry(pl.built.geometry, 25) }
  }, [pl.built])
  useEffect(
    () => () => {
      geom.dispose()
      edges.dispose()
    },
    [geom, edges],
  )
  const color = selected ? '#d6e4f5' : pl.mismatch ? '#e9a7a0' : METAL
  return (
    <group matrixAutoUpdate={false} matrix={pl.world}>
      <mesh
        geometry={geom}
        onClick={onClick}
        onPointerDown={drag?.onPointerDown}
        onPointerUp={drag?.onPointerUp}
        onPointerMove={(e) => {
          drag?.onPointerMove(e)
          onHover?.(e)
        }}
        onPointerOver={() => {
          if (drag) document.body.style.cursor = 'move'
        }}
        onPointerOut={() => {
          onHover?.(null)
          if (drag) document.body.style.cursor = ''
        }}
      >
        {/* clicks only: the visible skin is drawn below, outside and inside apart */}
        <meshBasicMaterial side={THREE.DoubleSide} colorWrite={false} depthWrite={false} />
      </mesh>
      <mesh geometry={geom} raycast={noHit}>
        <meshStandardMaterial
          color={color}
          metalness={0.3}
          roughness={0.45}
          side={THREE.FrontSide}
          transparent={xray}
          opacity={xray ? 0.2 : 1}
          depthWrite={!xray}
        />
      </mesh>
      <mesh geometry={geom} raycast={noHit}>
        <meshStandardMaterial color={INSIDE} metalness={0.1} roughness={0.7} side={THREE.BackSide} transparent={xray} opacity={xray ? 0.55 : 1} depthWrite={!xray} />
</mesh>
      {(lines === undefined || selected) && (
        <lineSegments geometry={edges}>
          <lineBasicMaterial color={selected ? BLUE : '#4b5157'} />
        </lineSegments>
      )}
      {lines && !selected && (
        <lineSegments geometry={lines}>
          <lineBasicMaterial color="#4b5157" />
        </lineSegments>
      )}
    </group>
  )
}

/** The inside (air side) of the metal: a color of its own so you can tell inside from outside. */
export const INSIDE = '#2a9d8f'
const noHit = () => null

/** Text that always faces the camera and keeps its size on screen. */
function Label({ text, position, bg = '#1f2328', fg = '#ffffff', size = 0.035 }: { text: string; position: THREE.Vector3; bg?: string; fg?: string; size?: number }) {
  const { tex, aspect } = useMemo(() => {
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')!
    const font = 'bold 44px system-ui, sans-serif'
    ctx.font = font
    const w = Math.ceil(ctx.measureText(text).width) + 36
    c.width = w
    c.height = 64
    ctx.font = font
    ctx.fillStyle = bg
    ctx.beginPath()
    ctx.roundRect(0, 0, w, 64, 14)
    ctx.fill()
    ctx.fillStyle = fg
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(text, w / 2, 34)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return { tex: t, aspect: w / 64 }
  }, [text, bg, fg])
  useEffect(() => () => tex.dispose(), [tex])
  return (
    <sprite position={position} scale={[size * aspect, size, 1]} renderOrder={10}>
      <spriteMaterial map={tex} depthTest={false} sizeAttenuation={false} transparent />
    </sprite>
  )
}

/** Plain line segments in world space. */
function Lines({ pts, color, onTop = false }: { pts: THREE.Vector3[]; color: string; onTop?: boolean }) {
  const g = useMemo(() => new THREE.BufferGeometry().setFromPoints(pts), [pts])
  useEffect(() => () => g.dispose(), [g])
  return (
    <lineSegments geometry={g} renderOrder={onTop ? 9 : 0}>
      <lineBasicMaterial color={color} depthTest={!onTop} transparent={onTop} />
    </lineSegments>
  )
}

/** A dimension: extension lines from a and b out along dir, the line between, and the size. */
function DimLine({ a, b, dir, off, text, color = '#1f2328' }: { a: THREE.Vector3; b: THREE.Vector3; dir: THREE.Vector3; off: number; text: string; color?: string }) {
  const pts = useMemo(() => {
    const a1 = a.clone().addScaledVector(dir, off)
    const b1 = b.clone().addScaledVector(dir, off)
    const t = b1.clone().sub(a1).normalize()
    const tick = Math.max(0.6, off * 0.18)
    const slash = (p: THREE.Vector3) => [p.clone().addScaledVector(t, -tick).addScaledVector(dir, -tick), p.clone().addScaledVector(t, tick).addScaledVector(dir, tick)]
    return [
      a.clone().addScaledVector(dir, off * 0.15),
      a.clone().addScaledVector(dir, off * 1.2),
      b.clone().addScaledVector(dir, off * 0.15),
      b.clone().addScaledVector(dir, off * 1.2),
      a1,
      b1,
      ...slash(a1),
      ...slash(b1),
    ]
  }, [a, b, dir, off])
  const mid = useMemo(() => a.clone().add(b).multiplyScalar(0.5).addScaledVector(dir, off), [a, b, dir, off])
  return (
    <>
      <Lines pts={pts} color={color} />
      <Label text={text} position={mid} bg="#ffffffee" fg={color} size={0.03} />
    </>
  )
}

function PortMarker({ world, port, active, onClick }: { world: THREE.Matrix4; port: Port; active: boolean; onClick: () => void }) {
  const m = useMemo(() => world.clone().multiply(port.matrix), [world, port])
  const r = port.profile.shape === 'round' ? port.profile.d / 2 : Math.min(port.profile.w, port.profile.h) / 2
  return (
    <group matrixAutoUpdate={false} matrix={m}>
      <mesh
        position={[0, 0, 0.3]}
        onClick={(e) => {
          e.stopPropagation()
          onClick()
        }}
      >
        <circleGeometry args={[Math.max(1, Math.min(r * 0.45, 3)), 32]} />
        <meshBasicMaterial color={active ? '#22a559' : '#f0a020'} side={THREE.DoubleSide} transparent opacity={0.9} depthTest={false} />
      </mesh>
    </group>
  )
}

/** When the last drag let go: the click that follows it isn't a pick. */
const dragEnded = { t: 0 }
const justDragged = () => performance.now() - dragEnded.t < 250

/** Pointer drag on a mesh: OrbitControls are paused while it lasts. */
function useDrag(onStart: (e: ThreeEvent<PointerEvent>) => void, onMove: (ray: THREE.Ray) => void, onEnd: (moved: boolean) => void) {
  const get = useThree((s) => s.get)
  const pause = (on: boolean) => {
    const c = get().controls as unknown as OrbitImpl | null
    if (c) c.enabled = !on
  }
  const st = useRef<{ id: number; moved: boolean } | null>(null)
  return {
    onPointerDown: (e: ThreeEvent<PointerEvent>) => {
      if (e.button !== 0) return
      e.stopPropagation()
      ;(e.target as unknown as Element).setPointerCapture(e.pointerId)
      st.current = { id: e.pointerId, moved: false }
      pause(true)
      onStart(e)
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      if (!st.current || st.current.id !== e.pointerId) return
      e.stopPropagation()
      st.current.moved = true
      onMove(e.ray)
    },
    onPointerUp: (e: ThreeEvent<PointerEvent>) => {
      if (!st.current || st.current.id !== e.pointerId) return
      e.stopPropagation()
      ;(e.target as unknown as Element).releasePointerCapture(e.pointerId)
      const moved = st.current.moved
      st.current = null
      if (moved) dragEnded.t = performance.now()
      pause(false)
      onEnd(moved)
    },
  }
}

/**
 * A box set on another box, selected: drag it to slide it across the face it
 * sits on. It moves the hole under it, so it stays on that face.
 */
function MovableMount(props: React.ComponentProps<typeof PieceMesh> & { host: Placed; onEditBox: (id: string, box: Box, final: boolean) => void }) {
  const { host, onEditBox, ...rest } = props
  const kid = rest.pl.piece as Box
  const parent = host.piece as Box
  const hole = parent.openings.find((o) => o.id === kid.parentPort)
  const start = useRef<{ plane: THREE.Plane; du: number; dv: number } | null>(null)
  const last = useRef<Box | null>(null)
  const M = boxMatrix(host)
  const f = hole ? faceAxes(hole.face, parent.w, parent.h, parent.l) : null
  const uvOf = (ray: THREE.Ray, plane: THREE.Plane) => {
    const hit = ray.intersectPlane(plane, new THREE.Vector3())
    if (!hit || !f) return null
    const p = hit.applyMatrix4(M.clone().invert()).sub(f.center)
    return [p.dot(f.u), p.dot(f.v)] as const
  }
  const drag = useDrag(
    (e) => {
      if (!hole || !f) return
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(f.n.clone().transformDirection(M), f.center.clone().applyMatrix4(M))
      const uv = uvOf(e.ray, plane)
      start.current = uv ? { plane, du: hole.u - uv[0], dv: hole.v - uv[1] } : null
    },
    (ray) => {
      const s = start.current
      if (!s || !hole) return
      const uv = uvOf(ray, s.plane)
      if (!uv) return
      const moved = clampOpening(parent, { ...hole, u: snap(uv[0] + s.du), v: snap(uv[1] + s.dv) })
      const next = { ...parent, openings: parent.openings.map((o) => (o.id === hole.id ? moved : o)) }
      last.current = next
      onEditBox(parent.id, next, false)
    },
    (moved) => {
      if (moved && last.current) onEditBox(parent.id, last.current, true)
      start.current = null
      last.current = null
    },
  )
  return <PieceMesh {...rest} drag={drag} />
}

/** A dot that stays the same size on screen. */
function Dot({ at, color, r = 0.011, children, ...rest }: { at: THREE.Vector3; color: string; r?: number; children?: React.ReactNode } & Record<string, unknown>) {
  const ref = useRef<THREE.Mesh>(null)
  useFrame(({ camera }) => {
    if (ref.current) ref.current.scale.setScalar(Math.max(0.2, camera.position.distanceTo(at) * r))
  })
  return (
    <mesh ref={ref} position={at} renderOrder={9} {...rest}>
      <sphereGeometry args={[1, 18, 12]} />
      <meshBasicMaterial color={color} depthTest={false} transparent />
      {children}
    </mesh>
  )
}

/**
 * The selected box's shape seen from the top: a dot on each top corner to drag
 * (the box follows), a + in the middle of each side to add a corner there, and
 * each side's length.
 */
function ShapeHandles({ pl, sel, onSelect, onEdit }: { pl: Placed; sel: number | null; onSelect: (i: number | null) => void; onEdit: (b: Box, final: boolean) => void }) {
  const b = pl.piece as Box
  const M = boxMatrix(pl)
  const pts = outlineOf(b)
  const top = b.h / 2
  const W = (x: number, z: number) => V(x, top, z).applyMatrix4(M)
  const start = useRef<{ i: number; plane: THREE.Plane; inv: THREE.Matrix4; M: THREE.Matrix4; box: Box; pts: Pt2[]; off: Pt2 } | null>(null)
  const last = useRef<Box | null>(null)
  const [hot, setHot] = useState<string | null>(null)
  const localHit = (ray: THREE.Ray, plane: THREE.Plane, inv: THREE.Matrix4): Pt2 | null => {
    const hit = ray.intersectPlane(plane, new THREE.Vector3())
    if (!hit) return null
    const p = hit.applyMatrix4(inv)
    return [p.x, p.z]
  }
  const drag = useDrag(
    (e) => {
      const i = Number((e.object as THREE.Object3D).userData.corner)
      const up = V(0, 1, 0).transformDirection(M)
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(up, W(0, 0))
      const inv = M.clone().invert()
      const h = localHit(e.ray, plane, inv)
      start.current = { i, plane, inv, M: M.clone(), box: b, pts, off: h ? [pts[i][0] - h[0], pts[i][1] - h[1]] : [0, 0] }
      onSelect(i)
    },
    (ray) => {
      const s = start.current
      if (!s) return
      const h = localHit(ray, s.plane, s.inv)
      if (!h) return
      let x = snap(h[0] + s.off[0])
      let z = snap(h[1] + s.off[1])
      // line up with another corner when close, so square notches come out square
      for (const [k, q] of s.pts.entries()) {
        if (k === s.i) continue
        if (Math.abs(q[0] - x) < 0.75) x = q[0]
        if (Math.abs(q[1] - z) < 0.75) z = q[1]
      }
      const next = s.pts.map((q, k) => (k === s.i ? ([x, z] as Pt2) : q))
      if (!isValid(next)) return
      const moved = reshapeBox(s.box, s.M, next)
      last.current = moved
      onEdit(moved, false)
    },
    (moved) => {
      if (moved && last.current) onEdit(last.current, true)
      start.current = null
      last.current = null
    },
  )
  const addAt = (i: number) => {
    const a = pts[i]
    const c = pts[(i + 1) % pts.length]
    const mid: Pt2 = [snap((a[0] + c[0]) / 2), snap((a[1] + c[1]) / 2)]
    const next = [...pts.slice(0, i + 1), mid, ...pts.slice(i + 1)]
    // a point on a straight side changes nothing yet: keep it as a corner to drag
    onEdit({ ...b, outline: next }, true)
    onSelect(i + 1)
  }
  const ws = walls(b)
  const outlinePts = [...pts, pts[0]].map(([x, z]) => W(x, z))
  const hover = (k: string) => ({
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation()
      setHot(k)
      document.body.style.cursor = k.startsWith('c') ? 'grab' : 'copy'
    },
    onPointerOut: () => {
      setHot(null)
      document.body.style.cursor = ''
    },
  })
  return (
    <group>
      <Lines pts={outlinePts} color={BLUE} onTop />
      {ws.map((w, i) => {
        const { len, dx, dz, angled } = wallSize(w)
        const mx = (w.a[0] + w.b[0]) / 2
        const mz = (w.a[1] + w.b[1]) / 2
        // the length sits just outside the side, clear of its + dot
        const n = wallNormal(b, w)
        const off = Math.min(6, Math.max(2.5, len * 0.12))
        return (
          <group key={`w${i}`}>
            <Label text={angled ? `${fmt(len)}" (${fmt(dx)} x ${fmt(dz)})` : `${fmt(len)}"`} position={W(mx + n.x * off, mz + n.z * off)} bg="#ffffffee" fg="#1f2328" size={0.026} />
            <Dot
              at={W(mx, mz)}
              color={hot === `m${i}` ? ORANGE : BLUE}
              r={0.009}
              {...hover(`m${i}`)}
              onClick={(e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation()
                addAt(i)
              }}
            />
            <Label text="+" position={W(mx, mz)} bg="#00000000" fg="#ffffff" size={0.03} />
          </group>
        )
      })}
      {pts.map(([x, z], i) => (
        <Dot
          key={`c${i}-${pts.length}`}
          at={W(x, z)}
          color={sel === i || hot === `c${i}` ? BLUE : ORANGE}
          userData={{ corner: i }}
          {...hover(`c${i}`)}
          {...drag}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            e.stopPropagation()
            onSelect(i)
          }}
        />
      ))}
    </group>
  )
}

/** Plane facing the camera that contains a line, for dragging along it. */
function dragPlane(origin: THREE.Vector3, axis: THREE.Vector3, ray: THREE.Ray): THREE.Plane {
  const d = ray.direction.clone()
  const n = d.sub(axis.clone().multiplyScalar(d.dot(axis)))
  if (n.lengthSq() < 1e-8) n.set(0, 1, 0)
  return new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), origin)
}

/** Arrow on a face: drag it to stretch the box that way. */
function StretchHandle({ pl, face, onEdit }: { pl: Placed; face: Face; onEdit: (b: Box, final: boolean) => void }) {
  const b = pl.piece as Box
  const M = useMemo(() => boxMatrix(pl), [pl])
  const f = faceAxes(face, b.w, b.h, b.l)
  const { key, axis } = faceDim(face)
  const reach = Math.max(0, ...b.openings.filter((o) => o.face === face && !o.full && Math.abs(o.u) < 4 && Math.abs(o.v) < 4).map((o) => o.collar))
  // drawn at unit size and scaled each frame so it stays the same size on screen
  const size = 1
  const faceW = f.center.clone().applyMatrix4(M)
  const nW = f.n.clone().transformDirection(M)
  const world = faceW.clone().addScaledVector(nW, reach + 2)
  const group = useRef<THREE.Group>(null)
  useFrame(({ camera }) => {
    const g = group.current
    if (!g) return
    const s = Math.max(0.3, camera.position.distanceTo(faceW) * 0.018)
    g.scale.setScalar(s)
    g.position.copy(faceW).addScaledVector(nW, reach + s * 1.6)
  })
  const axisW = axis.clone().transformDirection(M)
  const quat = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), axisW)
  const [hot, setHot] = useState(false)
  const start = useRef<{ box: Box; plane: THREE.Plane; t0: number; pos: [number, number, number] } | null>(null)
  const lastBox = useRef<Box | null>(null)

  const drag = useDrag(
    (e) => {
      const plane = dragPlane(world, axisW, e.ray)
      const hit = e.ray.intersectPlane(plane, new THREE.Vector3()) ?? world.clone()
      start.current = { box: b, plane, t0: hit.dot(axisW), pos: [...b.pos] as [number, number, number] }
    },
    (ray) => {
      const s = start.current
      if (!s) return
      const hit = ray.intersectPlane(s.plane, new THREE.Vector3())
      if (!hit) return
      let next: Box
      if (b.parentId) {
        // a box sitting on another stays put at its joint: sideways it grows both ways
        const away = faceDim(b.openings[0]?.face ?? 'bottom').key === key
        const size = Math.max(MIN_SIZE, snap(s.box[key] + (away ? 1 : 2) * (hit.dot(axisW) - s.t0)))
        const nb = { ...s.box, [key]: size }
        next = { ...nb, openings: nb.openings.map((o) => clampOpening(nb, o)) }
      } else {
        const size = snap(s.box[key] + hit.dot(axisW) - s.t0)
        const { box, shift } = stretchBox(s.box, face, Math.max(MIN_SIZE, size))
        // a box on its own keeps the opposite face where it was
        const sw = shift.clone().transformDirection(M).multiplyScalar(shift.length())
        next = { ...box, pos: [s.pos[0] + sw.x, s.pos[1] + sw.y, s.pos[2] + sw.z] as [number, number, number] }
      }
      lastBox.current = next
      onEdit(next, false)
    },
    (moved) => {
      if (moved && lastBox.current) onEdit(lastBox.current, true)
      start.current = null
      lastBox.current = null
    },
  )

  return (
    <group ref={group} position={world} quaternion={quat}>
      <mesh
        {...drag}
        onPointerOver={(e) => {
          e.stopPropagation()
          setHot(true)
          document.body.style.cursor = 'grab'
        }}
        onPointerOut={() => {
          setHot(false)
          document.body.style.cursor = ''
        }}
        renderOrder={8}
      >
        <coneGeometry args={[size * 0.55, size * 1.3, 20]} />
        <meshBasicMaterial color={hot ? BLUE : ORANGE} depthTest={false} transparent />
      </mesh>
      <mesh position={[0, -size * 0.9, 0]} renderOrder={8}>
        <cylinderGeometry args={[size * 0.16, size * 0.16, size * 0.9, 10]} />
        <meshBasicMaterial color={hot ? BLUE : ORANGE} depthTest={false} transparent />
      </mesh>
    </group>
  )
}

const shapes = new Map<string, THREE.ShapeGeometry>()

/** The flat shape of an opening laid on its face (kept per size: there are only a few). */
function openingShape(p: Profile): THREE.ShapeGeometry {
  const key = JSON.stringify(p)
  let g = shapes.get(key)
  if (!g) {
    g = new THREE.ShapeGeometry(new THREE.Shape(outline(p).map(([x, y]) => new THREE.Vector2(x, y))))
    shapes.set(key, g)
  }
  return g
}

/** Click to pick an opening, drag to slide it around its face. */
function OpeningPad({
  pl,
  openingId,
  active,
  locked,
  onSelect,
  onEdit,
}: {
  pl: Placed
  openingId: string
  active: boolean
  locked: boolean
  onSelect: () => void
  onEdit: (b: Box, final: boolean) => void
}) {
  const b = pl.piece as Box
  const o = b.openings.find((x) => x.id === openingId)!
  const M = boxMatrix(pl)
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const prof: Profile = o.full ? { shape: 'rect', w: f.du, h: f.dv } : o.profile
  const geom = openingShape(prof)
  const local = new THREE.Matrix4()
    .makeBasis(f.u, f.v, f.n)
    .setPosition(f.center.clone().addScaledVector(f.u, o.full ? 0 : o.u).addScaledVector(f.v, o.full ? 0 : o.v).addScaledVector(f.n, 0.08))
  const m = M.clone().multiply(local)
  const [hot, setHot] = useState(false)
  const start = useRef<{ plane: THREE.Plane; du: number; dv: number } | null>(null)
  const last = useRef<Box | null>(null)
  const inv = M.clone().invert()

  const uvOf = (ray: THREE.Ray, plane: THREE.Plane) => {
    const hit = ray.intersectPlane(plane, new THREE.Vector3())
    if (!hit) return null
    const p = hit.applyMatrix4(inv).sub(f.center)
    return [p.dot(f.u), p.dot(f.v)] as const
  }

  const drag = useDrag(
    (e) => {
      onSelect()
      if (locked || o.full) return
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(f.n.clone().transformDirection(M), f.center.clone().applyMatrix4(M))
      const uv = uvOf(e.ray, plane)
      start.current = uv ? { plane, du: o.u - uv[0], dv: o.v - uv[1] } : null
    },
    (ray) => {
      const s = start.current
      if (!s) return
      const uv = uvOf(ray, s.plane)
      if (!uv) return
      const moved = clampOpening(b, { ...o, u: snap(uv[0] + s.du), v: snap(uv[1] + s.dv) })
      const next = { ...b, openings: b.openings.map((x) => (x.id === o.id ? moved : x)) }
      last.current = next
      onEdit(next, false)
    },
    (moved) => {
      if (moved && last.current) onEdit(last.current, true)
      start.current = null
      last.current = null
    },
  )

  return (
    <mesh
      matrixAutoUpdate={false}
      matrix={m}
      geometry={geom}
      {...drag}
      onPointerOver={(e) => {
        e.stopPropagation()
        setHot(true)
        document.body.style.cursor = locked || o.full ? 'pointer' : 'move'
      }}
      onPointerOut={() => {
        setHot(false)
        document.body.style.cursor = ''
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <meshBasicMaterial color={active ? BLUE : '#4d8de0'} transparent opacity={o.full ? (active ? 0.22 : hot ? 0.12 : 0) : active ? 0.55 : hot ? 0.3 : 0.08} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

/** A box set on another box (its first opening is the open or closed joining face). */
const isMountedBox = (b: Box) => !!b.parentId && !!b.openings[0]?.full

/**
 * The canvas as a picture, cut down to what's drawn on it (plus a margin): the
 * empty background around the piece is trimmed off, so it fills the page.
 */
function trimmed(src: HTMLCanvasElement): string {
  const w = src.width
  const h = src.height
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  if (!ctx) return src.toDataURL('image/png')
  ctx.drawImage(src, 0, 0)
  const px = ctx.getImageData(0, 0, w, h).data
  const bg = [px[0], px[1], px[2], px[3]]
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4
      if (Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) + Math.abs(px[i + 3] - bg[3]) > 24) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  if (x1 < 0) return src.toDataURL('image/png')
  const m = Math.round(Math.max(x1 - x0, y1 - y0) * 0.06) + 8
  x0 = Math.max(0, x0 - m)
  y0 = Math.max(0, y0 - m)
  x1 = Math.min(w, x1 + m)
  y1 = Math.min(h, y1 + m)
  const out = document.createElement('canvas')
  out.width = x1 - x0
  out.height = y1 - y0
  const o = out.getContext('2d')!
  // a see-through background stays see-through; a solid one is kept
  if (bg[3] > 250) {
    o.fillStyle = `rgb(${bg[0]},${bg[1]},${bg[2]})`
    o.fillRect(0, 0, out.width, out.height)
  }
  o.drawImage(c, x0, y0, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

/** A collar in the clean picture: what it is and its size, on its open end. */
function CollarTag({ pl, ext }: { pl: Placed; ext: Extension }) {
  const b = pl.piece as Box
  const f = faceAxes(ext.end, b.w, b.h, b.l)
  const M = boxMatrix(pl)
  // along its long side, toward the right, clear of the piece's own sizes in the middle
  const along = f.du >= f.dv ? f.u.clone().multiplyScalar(f.du * 0.3) : f.v.clone().multiplyScalar(f.dv * 0.3)
  if (along.clone().transformDirection(M).x < 0) along.negate()
  const at = f.center.clone().add(along).addScaledVector(f.n, 1.5).applyMatrix4(M)
  return <Label text={`Collar ${extensionSize(ext)}`} position={at} bg="#ffffffee" fg="#1f2328" size={0.03} />
}

/** Overall sizes of a box, drawn on it like a shop drawing. */
function BoxDims({ pl, ext }: { pl: Placed; ext?: Extension | null }) {
  const b = pl.piece as Box
  const M = boxMatrix(pl)
  const reach = (faces: Face[]) => Math.max(0, ...b.openings.filter((o) => faces.includes(o.face)).map((o) => o.collar))
  const base = Math.min(10, Math.max(3, Math.max(b.w, b.h, b.l) * 0.07))
  const P = (x: number, y: number, z: number) => V(x, y, z).applyMatrix4(M)
  const D = (x: number, y: number, z: number) => V(x, y, z).transformDirection(M)
  const [w, h, l] = [b.w / 2, b.h / 2, b.l / 2]
  if (isMountedBox(b)) {
    // a box on another box: sizes along its outer edges, clear of the box below,
    // named the way the piece's are, and how far it sticks out
    const names = ext ? extensionSizeLabels(ext) : { w: 'Width', h: 'Height', l: 'Depth' }
    const tag = (k: 'w' | 'h' | 'l') =>
      names[k] === 'Sticks out' ? `sticks out ${fmtIn(ext ? ext.out : b[k])}` : `${fmtIn(b[k])} ${names[k][0]}`
    return (
      <>
        <DimLine a={P(-w, h, -l)} b={P(w, h, -l)} dir={D(0, 0, -1)} off={base + reach(['back'])} text={tag('w')} />
        <DimLine a={P(w, -h + (b.sink ?? 0) * 2 * 0.5, l)} b={P(w, h, l)} dir={D(1, 0, 0)} off={base + reach(['right'])} text={tag('h')} />
        <DimLine a={P(w, h, l)} b={P(w, h, -l)} dir={D(1, 0, 0)} off={base + reach(['right'])} text={tag('l')} />
      </>
    )
  }
  return (
    <>
      <DimLine a={P(-w, -h, l)} b={P(w, -h, l)} dir={D(0, 0, 1)} off={base + reach(['front'])} text={`${fmtIn(b.w)} W`} />
      <DimLine a={P(-w, -h, l)} b={P(-w, h, l)} dir={D(-1, 0, 0)} off={base + reach(['left'])} text={`${fmtIn(b.h)} H`} />
      <DimLine a={P(w, -h, l)} b={P(w, -h, -l)} dir={D(1, 0, 0)} off={base + reach(['right'])} text={`${fmtIn(b.l)} D`} />
    </>
  )
}

/** Where the selected opening sits: its center measured from two edges of the face. */
function OpeningDims({ pl, openingId, sizeTag = true }: { pl: Placed; openingId: string; sizeTag?: boolean }) {
  const b = pl.piece as Box
  const o = b.openings.find((x) => x.id === openingId)
  if (!o || o.full) return null
  const M = boxMatrix(pl)
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const lift = f.n.clone().multiplyScalar(0.2)
  const at = (u: number, v: number) => f.center.clone().addScaledVector(f.u, u).addScaledVector(f.v, v).add(lift).applyMatrix4(M)
  const c = at(o.u, o.v)
  const e1 = at(-f.du / 2, o.v)
  const e2 = at(o.u, -f.dv / 2)
  const lay = layout(b, o)
  const k = Math.min(3, Math.max(1, Math.min(f.du, f.dv) * 0.08))
  const cross = [at(o.u - k, o.v), at(o.u + k, o.v), at(o.u, o.v - k), at(o.u, o.v + k)]
  return (
    <>
      <Lines pts={[e1, c, e2, c, ...cross]} color={BLUE} onTop />
      <Label text={`${fmtIn(lay.across)} from ${lay.acrossFrom} to center`} position={e1.clone().add(c).multiplyScalar(0.5)} bg="#ffffffee" fg={BLUE} size={0.026} />
      <Label text={`${fmtIn(lay.up)} from ${lay.upFrom} to center`} position={e2.clone().add(c).multiplyScalar(0.5)} bg="#ffffffee" fg={BLUE} size={0.026} />
      {sizeTag && <Label
        text={profileText(o.profile)}
        position={at(o.u + (o.profile.shape === 'round' ? o.profile.d : o.profile.w) / 2 + 2, o.v + (o.profile.shape === 'round' ? o.profile.d : o.profile.h) / 2 + 2).addScaledVector(f.n.clone().transformDirection(M), o.collar)}
        bg={BLUE}
        size={0.03}
      />}
    </>
  )
}

/** The selected (closed) face, tinted. */
function FaceHighlight({ pl, face }: { pl: Placed; face: Face }) {
  const b = pl.piece as Box
  const f = faceAxes(face, b.w, b.h, b.l)
  const geom = openingShape({ shape: 'rect', w: f.du, h: f.dv })
  const m = boxMatrix(pl).multiply(new THREE.Matrix4().makeBasis(f.u, f.v, f.n).setPosition(f.center.clone().addScaledVector(f.n, 0.06)))
  return (
    <mesh matrixAutoUpdate={false} matrix={m} geometry={geom} raycast={() => null}>
      <meshBasicMaterial color={BLUE} transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

/**
 * Where a box sits on the box below it: the gaps from that face's edges to the
 * box's edges (out in the open, where they can be read), and the joint outlined:
 * green when it's open through, grey when it's closed off.
 */
function MountDims({ host, holeId }: { host: Placed; holeId: string }) {
  const b = host.piece as Box
  const o = b.openings.find((x) => x.id === holeId)
  if (!o || o.full || o.profile.shape !== 'rect') return null
  const M = boxMatrix(host)
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const lift = f.n.clone().multiplyScalar(0.25)
  const at = (u: number, v: number) => f.center.clone().addScaledVector(f.u, u).addScaledVector(f.v, v).add(lift).applyMatrix4(M)
  const { w, h } = o.profile
  const [l, r, bt, tp] = [o.u - w / 2, o.u + w / 2, o.v - h / 2, o.v + h / 2]
  const color = o.blank ? '#646d76' : '#1f8f4e'
  const outline = [at(l, bt), at(r, bt), at(r, bt), at(r, tp), at(r, tp), at(l, tp), at(l, tp), at(l, bt)]
  const gaps: { a: THREE.Vector3; b: THREE.Vector3; len: number }[] = [
    { a: at(-f.du / 2, o.v), b: at(l, o.v), len: l + f.du / 2 },
    { a: at(r, o.v), b: at(f.du / 2, o.v), len: f.du / 2 - r },
    { a: at(o.u, -f.dv / 2), b: at(o.u, bt), len: bt + f.dv / 2 },
    { a: at(o.u, tp), b: at(o.u, f.dv / 2), len: f.dv / 2 - tp },
  ].filter((g) => g.len > 0.01)
  return (
    <>
      <Lines pts={outline} color={color} onTop />
      <Lines pts={gaps.flatMap((g) => [g.a, g.b])} color={BLUE} onTop />
      <Label text={o.blank ? 'closed off' : 'open through'} position={at(l, bt)} bg={color} size={0.022} />
      {gaps.map((g, i) => (
        <Label key={i} text={fmtIn(g.len)} position={g.a.clone().add(g.b).multiplyScalar(0.5)} bg="#ffffffee" fg={BLUE} size={0.026} />
      ))}
    </>
  )
}

/** Shows where a new opening will go while you hover over the box. */
function Ghost({ pl, face, u, v, placing }: { pl: Placed; face: Face; u: number; v: number; placing: Profile | 'full' }) {
  const b = pl.piece as Box
  const f = faceAxes(face, b.w, b.h, b.l)
  const prof: Profile = placing === 'full' ? { shape: 'rect', w: f.du, h: f.dv } : placing
  const geom = openingShape(prof)
  const m = boxMatrix(pl).multiply(
    new THREE.Matrix4()
      .makeBasis(f.u, f.v, f.n)
      .setPosition(f.center.clone().addScaledVector(f.u, placing === 'full' ? 0 : u).addScaledVector(f.v, placing === 'full' ? 0 : v).addScaledVector(f.n, 0.1)),
  )
  return (
    <mesh matrixAutoUpdate={false} matrix={m} geometry={geom} raycast={() => null}>
      <meshBasicMaterial color="#22a559" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  )
}

function Rig({ placed, apiRef }: { placed: Map<string, Placed>; apiRef: React.MutableRefObject<ViewportApi | null> }) {
  const { camera, gl, controls, scene } = useThree()
  const placedRef = useRef(placed)
  useEffect(() => {
    placedRef.current = placed
  }, [placed])
  useEffect(() => {
    const fit = (room = 1) => {
      const b = bounds(placedRef.current)
      if (b.isEmpty()) b.set(new THREE.Vector3(-24, 0, -24), new THREE.Vector3(24, 24, 24))
      const c = b.getCenter(new THREE.Vector3())
      const r = Math.max(12, b.getSize(new THREE.Vector3()).length() / 2)
      // fit the narrower way: the view can be taller than it is wide
      const cam = camera as THREE.PerspectiveCamera
      const half = (cam.fov * Math.PI) / 360
      const halfW = Math.atan(Math.tan(half) * cam.aspect)
      const dist = r / Math.sin(Math.min(half, halfW))
      const dir = new THREE.Vector3(0.9, 0.7, 1.1).normalize()
      camera.position.copy(c).addScaledVector(dir, dist * 0.95 * room)
      camera.near = dist / 100
      camera.far = dist * 20
      camera.updateProjectionMatrix()
      const ctl = controls as unknown as OrbitImpl | null
      if (ctl) {
        ctl.target.copy(c)
        ctl.update()
      } else camera.lookAt(c)
    }
    apiRef.current = {
      fit,
      capture: () => {
        gl.render(scene, camera)
        return trimmed(gl.domElement)
      },
    }
  }, [camera, gl, controls, scene, apiRef])
  const fitted = useRef(false)
  useEffect(() => {
    if (!fitted.current && controls) {
      fitted.current = true
      apiRef.current?.fit()
    }
  }, [controls, apiRef])
  return null
}

/** The face and spot (snapped, kept on the face) under the pointer on a box. */
function spotOn(pl: Placed, point: THREE.Vector3, placing: Profile | 'full') {
  const b = pl.piece as Box
  const p = point.clone().applyMatrix4(boxMatrix(pl).invert())
  const face = faceAt(b, p)
  const f = faceAxes(face, b.w, b.h, b.l)
  const rel = p.sub(f.center)
  if (placing === 'full') return { face, u: 0, v: 0 }
  const o = clampOpening(b, { id: '', face, u: snap(rel.dot(f.u), 0.5), v: snap(rel.dot(f.v), 0.5), profile: placing, collar: 0 })
  return { face, u: o.u, v: o.v }
}

/** The opening of a box under a clicked point, if any. */
function openingAt(pl: Placed, point: THREE.Vector3): string | null {
  const b = pl.piece as Box
  const p = point.clone().applyMatrix4(boxMatrix(pl).invert())
  for (const o of b.openings) {
    const f = faceAxes(o.face, b.w, b.h, b.l)
    const rel = p.clone().sub(f.center)
    const out = rel.dot(f.n)
    if (out < -0.3 || out > o.collar + 0.3) continue
    if (o.full) {
      if (Math.abs(out) < 0.3) return o.id
      continue
    }
    const du = rel.dot(f.u) - o.u
    const dv = rel.dot(f.v) - o.v
    const inside = o.profile.shape === 'round' ? Math.hypot(du, dv) <= o.profile.d / 2 + 0.3 : Math.abs(du) <= o.profile.w / 2 + 0.3 && Math.abs(dv) <= o.profile.h / 2 + 0.3
    if (inside) return o.id
  }
  return null
}

export function Viewport(props: Props) {
  const { design, placed, xray, selected, selOpening, selFace, onSelectFace, target, placing, onSelect, onSelectOpening, onEditBox, onPlace, present, showMarks, showSizes, apiRef, shapeEdit, selCorner, onSelectCorner } = props
  const [hover, setHover] = useState<{ face: Face; u: number; v: number } | null>(null)
  const floor = useMemo(() => {
    const b = bounds(placed)
    return b.isEmpty() ? 0 : b.min.y - 0.05
  }, [placed])
  const ports = useMemo(() => openPorts(design, placed), [design, placed])
  const sel = selected ? placed.get(selected) : undefined
  // one set of lines per piece that has boxes set into it
  const groupLines = useMemo(() => {
    const m = new Map<string, THREE.BufferGeometry>()
    for (const g of shopPieces(placed)) if (g.length > 1) m.set(g[0].piece.id, pieceLines(mergedBuilt(g)))
    return m
  }, [placed])
  useEffect(() => () => groupLines.forEach((g) => g.dispose()), [groupLines])
  const selBox = sel && sel.piece.kind === 'box' ? sel : undefined
  const labels = useMemo(() => {
    const out: { key: string; text: string; at: THREE.Vector3; size: boolean }[] = []
    // one number per shop piece: a box set into another box is part of it
    const roots = [...placed.values()].filter((pl) => pl.root === pl.piece.id)
    if (showMarks && roots.length > 1)
      for (const pl of roots) {
        pl.built.geometry.computeBoundingBox()
        const c = pl.built.geometry.boundingBox!.getCenter(new THREE.Vector3()).applyMatrix4(pl.world)
        out.push({ key: pl.piece.id, text: `${pl.mark}`, at: c, size: false })
      }
    if (showSizes) {
      // a hole a collar comes out of is the collar's: its tag has the size
      const joints = new Set([...placed.values()].filter((k) => k.piece.kind === 'box' && k.piece.parentId).map((k) => `${k.piece.parentId}:${k.piece.parentPort}`))
      for (const pl of placed.values())
        for (const port of pl.built.ports) {
          if (port.dir !== 'out' && pl.piece.parentId) continue
          if (joints.has(`${pl.piece.id}:${port.key}`)) continue
          // a collar's open end: its size is in the collar's own tag
          if (pl.piece.kind === 'box' && pl.piece.parentId && pl.piece.openings.find((o) => o.id === port.key)?.full) continue
          const at = new THREE.Vector3().setFromMatrixPosition(pl.world.clone().multiply(port.matrix))
          out.push({ key: `${pl.piece.id}:${port.key}`, text: profileText(port.profile), at, size: true })
        }
    }
    return out
  }, [placed, showMarks, showSizes])

  const editing = !present && selBox
  // the clean picture (client view) shows sizes; the sheet's render doesn't: its sizes are in the drawings
  const dimBoxes = present ? (showSizes ? [...placed.values()].filter((p) => p.piece.kind === 'box') : []) : selBox ? [selBox] : []

  return (
    <Canvas
      camera={{ fov: 40, position: [90, 70, 110], near: 1, far: 5000 }}
      gl={{ preserveDrawingBuffer: true, antialias: true }}
      onPointerMissed={() => {
        if (!justDragged()) onSelect(null)
      }}
      style={{ background: present ? '#ffffff' : '#eef1f4', cursor: placing ? 'crosshair' : undefined }}
    >
      <hemisphereLight args={['#ffffff', '#8a939c', 1.6]} />
      <directionalLight position={[60, 120, 80]} intensity={1.6} />
      <directionalLight position={[-80, 40, -60]} intensity={0.6} />
      {!present && (
        <Grid
          position={[0, floor, 0]}
          cellSize={6}
          sectionSize={24}
          cellColor="#cfd5db"
          sectionColor="#aab3bc"
          fadeDistance={900}
          fadeStrength={1.5}
          infiniteGrid
        />
      )}
      {[...placed.values()].map((pl) => {
        const lines = pl.root !== pl.piece.id ? null : groupLines.get(pl.piece.id)
        // a selected box set into another: the box under it goes see-through so you can see the joint
        const seeInto = !present && sel?.piece.kind === 'box' && isMountedBox(sel.piece) && sel.piece.parentId === pl.piece.id
        const isSel = pl.piece.id === selected
        const placingHere = isSel && placing && pl.piece.kind === 'box'
        const host = pl.piece.parentId ? placed.get(pl.piece.parentId) : undefined
        const movable = isSel && !present && !placing && pl.piece.kind === 'box' && pl.piece.openings[0]?.full && host?.piece.kind === 'box'
        const Mesh = movable ? MovableMount : PieceMesh
        return (
          <Mesh
            key={pl.piece.id}
            host={host!}
            onEditBox={onEditBox}
            pl={pl}
            lines={lines}
            selected={!present && isSel}
            xray={xray || seeInto}
            onHover={
              placingHere
                ? (e) => {
                    if (!e) return setHover(null)
                    e.stopPropagation()
                    setHover(spotOn(pl, e.point, placing))
                  }
                : undefined
            }
            onClick={(e) => {
              e.stopPropagation()
              if (e.delta > 4 || justDragged()) return
              if (placingHere) {
                // no openings in a wall cut at an angle (yet)
                if (onCutWall(pl.piece as Box, e.point.clone().applyMatrix4(boxMatrix(pl).invert()))) return
                const s = spotOn(pl, e.point, placing)
                setHover(null)
                onPlace(pl.piece.id, s.face, s.u, s.v)
                return
              }
              if (pl.piece.kind === 'box') {
                // an opening if you hit one, otherwise the face you clicked (inside or out)
                const b = pl.piece as Box
                const id = openingAt(pl, e.point)
                const o = id ? b.openings.find((x) => x.id === id) : undefined
                onSelect(pl.piece.id)
                if (!o && onCutWall(b, e.point.clone().applyMatrix4(boxMatrix(pl).invert()))) return
                if (o && !o.full) onSelectOpening(pl.piece.id, o.id)
                else onSelectFace(pl.piece.id, o ? o.face : faceAt(b, e.point.clone().applyMatrix4(boxMatrix(pl).invert())))
              } else onSelect(pl.piece.id)
            }}
          />
        )
      })}

      {editing && !placing && shapeEdit && !selBox.piece.parentId && (
        <ShapeHandles pl={selBox} sel={selCorner} onSelect={onSelectCorner} onEdit={(b, fin) => onEditBox(selBox.piece.id, b, fin)} />
      )}
      {editing && !placing && !(shapeEdit && !selBox.piece.parentId) && (
        <>
          {FACES.filter((f) => !selBox.piece.parentId || (selBox.piece as Box).openings[0]?.face !== f).map((f) => (
            <StretchHandle key={f} pl={selBox} face={f} onEdit={(b, fin) => onEditBox(selBox.piece.id, b, fin)} />
          ))}
          {(selBox.piece as Box).openings.map((o, i) => (
            <OpeningPad
              key={o.id}
              pl={selBox}
              openingId={o.id}
              active={o.full ? o.face === selFace : o.id === selOpening}
              locked={!!selBox.piece.parentId && i === 0}
              onSelect={() => (o.full ? onSelectFace(selBox.piece.id, o.face) : onSelectOpening(selBox.piece.id, o.id))}
              onEdit={(b, fin) => onEditBox(selBox.piece.id, b, fin)}
            />
          ))}
          {selOpening && <OpeningDims pl={selBox} openingId={selOpening} />}
          {selBox.piece.parentId && placed.get(selBox.piece.parentId)?.piece.kind === 'box' && (
            <MountDims host={placed.get(selBox.piece.parentId)!} holeId={selBox.piece.parentPort} />
          )}
          {selFace && !(selBox.piece as Box).openings.some((o) => o.face === selFace && o.full) && <FaceHighlight pl={selBox} face={selFace} />}
        </>
      )}
      {editing && placing && hover && <Ghost pl={selBox} placing={placing} {...hover} />}
      {dimBoxes.map((pl) => {
        const ext = extensionOf(pl, pl.piece.parentId ? placed.get(pl.piece.parentId) : undefined)
        // in the clean picture a collar is part of the piece: one tag, not a second set of sizes
        if (present && ext) return <CollarTag key={`d-${pl.piece.id}`} pl={pl} ext={ext} />
        return <BoxDims key={`d-${pl.piece.id}`} pl={pl} ext={ext} />
      })}

      {!present &&
        sel &&
        sel.piece.kind !== 'box' &&
        ports
          .filter((p) => p.pieceId === sel.piece.id)
          .map(({ pieceId, port }) => (
            <PortMarker
              key={`${pieceId}:${port.key}`}
              world={placed.get(pieceId)!.world}
              port={port}
              active={target?.pieceId === pieceId && target.port === port.key}
              onClick={() => onSelect(pieceId, port.key)}
            />
          ))}
      {labels.map((l) =>
        l.size ? (
          <Label key={`s-${l.key}`} text={l.text} position={l.at} bg="#ffffffee" fg="#1f2328" size={0.03} />
        ) : (
          <Label key={`m-${l.key}`} text={l.text} position={l.at} bg={l.key === selected ? BLUE : '#1f2328'} size={l.text.length > 3 ? 0.026 : 0.035} />
        ),
      )}
      <OrbitControls makeDefault enableDamping={false} />
      <Rig placed={placed} apiRef={apiRef} />
    </Canvas>
  )
}
