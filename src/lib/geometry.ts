import * as THREE from 'three'
import { dedupe, isShaped, outlineOf, sideSpans, wallNormal, walls } from './outline'
import type { Box, Cap, Elbow, Face, Opening, Piece, Profile, Straight, Transition, Turn } from './types'

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const ROUND_SEGS = 64

export interface Port {
  key: string
  dir: 'in' | 'out'
  /** Frame in the piece's local axes: +Z is the way the air moves, +Y is "up" for the profile. */
  matrix: THREE.Matrix4
  profile: Profile
}

export interface Built {
  /** Triangles in the piece's local axes (inlet at the origin, air along +Z). */
  geometry: THREE.BufferGeometry
  ports: Port[]
  /** Local axes -> drawing axes (a box is drawn in its own width/height/length axes). */
  drawing: THREE.Matrix4
}

/** A port frame: Z = fwd, Y = up, X = Y × Z. */
export function frame(pos: THREE.Vector3, fwd: THREE.Vector3, up: THREE.Vector3): THREE.Matrix4 {
  const z = fwd.clone().normalize()
  const x = new THREE.Vector3().crossVectors(up, z).normalize()
  const y = new THREE.Vector3().crossVectors(z, x)
  return new THREE.Matrix4().makeBasis(x, y, z).setPosition(pos)
}

// ---------- profile outlines ----------

function rectCorners(w: number, h: number): [number, number][] {
  // Counter-clockwise seen from +Z, starting bottom-right.
  return [
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
    [-w / 2, -h / 2],
  ]
}

function circle(d: number, a0: number, a1: number, n: number): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    out.push([(d / 2) * Math.cos(a), (d / 2) * Math.sin(a)])
  }
  return out
}

/** Closed outline (last point repeats the first). */
export function outline(p: Profile): [number, number][] {
  if (p.shape === 'round') return circle(p.d, 0, Math.PI * 2, ROUND_SEGS)
  const c = rectCorners(p.w, p.h)
  return [...c, c[0]]
}

type Pair = [[number, number], [number, number]]

/**
 * Matched points around two profiles. Straight lines between matched points
 * make the surface. Rect to round is the shop construction: four flat
 * triangles (each side to one point on the circle) and four cones (each
 * corner to a quarter of the circle), so the change is smooth.
 */
export function pairs(a: Profile, b: Profile): Pair[] {
  if (a.shape === 'round' && b.shape === 'round') {
    const ca = outline(a)
    const cb = outline(b)
    return ca.map((p, i) => [p, cb[i]])
  }
  if (a.shape === 'rect' && b.shape === 'rect') {
    const ca = outline(a)
    const cb = outline(b)
    return ca.map((p, i) => [p, cb[i]])
  }
  if (a.shape === 'round' && b.shape === 'rect') {
    return pairs(b, a).map(([p, q]) => [q, p])
  }
  // rect -> round
  const r = a as { shape: 'rect'; w: number; h: number }
  const d = (b as { shape: 'round'; d: number }).d
  const [br, tr, tl, bl] = rectCorners(r.w, r.h)
  const q = ROUND_SEGS / 4
  const out: Pair[] = []
  const corners = [tr, tl, bl, br]
  const startOfSide = [br, tr, tl, bl]
  for (let s = 0; s < 4; s++) {
    const a0 = (s * Math.PI) / 2
    const arc = circle(d, a0, a0 + Math.PI / 2, q)
    out.push([startOfSide[s], arc[0]]) // flat triangle: side start -> circle point
    for (const pt of arc) out.push([corners[s], pt]) // cone: corner -> quarter circle
  }
  out.push(out[0])
  return out
}

// ---------- triangle building ----------

/**
 * Triangles, each tagged with the sheet it belongs to. Where two sheets meet
 * (a seam, a gore joint, a collar on a face) the drawing always shows a line.
 */
class Mesh {
  pos: number[] = []
  sheet: number[] = []
  private current = 0

  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
    const ab = b.clone().sub(a)
    const ac = c.clone().sub(a)
    if (ab.cross(ac).lengthSq() < 1e-10) return
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
    this.sheet.push(this.current, this.current, this.current)
  }

  /** Surface between two matched loops: one sheet. */
  strip(a: THREE.Vector3[], b: THREE.Vector3[]) {
    this.current++
    for (let i = 0; i < a.length - 1; i++) {
      this.tri(a[i], a[i + 1], b[i + 1])
      this.tri(a[i], b[i + 1], b[i])
    }
  }

  add(g: THREE.BufferGeometry) {
    this.current++
    const src = g.index ? g.toNonIndexed() : g
    const arr = src.getAttribute('position').array
    for (let i = 0; i < arr.length; i++) this.pos.push(arr[i])
    for (let i = 0; i < arr.length / 3; i++) this.sheet.push(this.current)
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('sheet', new THREE.Float32BufferAttribute(this.sheet, 1))
    return g
  }
}

const inlet = (p: Profile): Port => ({ key: 'in', dir: 'in', matrix: new THREE.Matrix4(), profile: p })

function at(m: THREE.Matrix4, pts: [number, number][], z = 0): THREE.Vector3[] {
  return pts.map(([x, y]) => V(x, y, z).applyMatrix4(m))
}

// ---------- pieces ----------

function straight(p: Straight): Built {
  const m = new Mesh()
  const o = outline(p.profile)
  const I = new THREE.Matrix4()
  m.strip(at(I, o, 0), at(I, o, p.length))
  const pr = p.profile
  if (p.flange && p.flange > 0) {
    // the flange it screws on with: a flat ring around the inlet end
    if (pr.shape === 'round') m.add(new THREE.RingGeometry(pr.d / 2, pr.d / 2 + p.flange, 48))
    else {
      const ring = new THREE.Shape()
      const f = p.flange
      ring.moveTo(-pr.w / 2 - f, -pr.h / 2 - f).lineTo(pr.w / 2 + f, -pr.h / 2 - f).lineTo(pr.w / 2 + f, pr.h / 2 + f).lineTo(-pr.w / 2 - f, pr.h / 2 + f).closePath()
      const hole = new THREE.Path()
      hole.moveTo(-pr.w / 2, -pr.h / 2).lineTo(-pr.w / 2, pr.h / 2).lineTo(pr.w / 2, pr.h / 2).lineTo(pr.w / 2, -pr.h / 2).closePath()
      ring.holes.push(hole)
      m.add(new THREE.ShapeGeometry(ring))
    }
  }
  const n = Math.round(p.spacers ?? 0)
  if (n > 0 && pr.shape === 'rect') {
    // spacers across the short way, flush with the open end
    const alongX = pr.w >= pr.h
    const long = alongX ? pr.w : pr.h
    const across = alongX ? pr.h : pr.w
    const strap = Math.min(p.length, Math.max(0.25, p.spacerWidth ?? 1))
    for (let i = 1; i <= n; i++) {
      const c = -long / 2 + (long / (n + 1)) * i
      const g = new THREE.PlaneGeometry(Math.max(0.05, across - 0.08), strap)
      // plate in the (across, z) plane
      const ax = alongX ? V(0, 1, 0) : V(1, 0, 0)
      const basis = new THREE.Matrix4().makeBasis(ax, V(0, 0, 1), ax.clone().cross(V(0, 0, 1)))
      basis.setPosition(alongX ? V(c, 0, p.length - strap / 2) : V(0, c, p.length - strap / 2))
      g.applyMatrix4(basis)
      m.add(g)
    }
  }
  return {
    geometry: m.geometry(),
    ports: [inlet(p.profile), { key: 'out', dir: 'out', matrix: frame(V(0, 0, p.length), V(0, 0, 1), V(0, 1, 0)), profile: p.profile }],
    drawing: new THREE.Matrix4(),
  }
}

function transition(p: Transition): Built {
  const m = new Mesh()
  const pr = pairs(p.from, p.to)
  const a = pr.map(([q]) => V(q[0], q[1], 0))
  const b = pr.map(([, q]) => V(q[0] + p.offsetX, q[1] + p.offsetY, p.length))
  m.strip(a, b)
  return {
    geometry: m.geometry(),
    ports: [
      inlet(p.from),
      { key: 'out', dir: 'out', matrix: frame(V(p.offsetX, p.offsetY, p.length), V(0, 0, 1), V(0, 1, 0)), profile: p.to },
    ],
    drawing: new THREE.Matrix4(),
  }
}

/** Looking downstream (+Z) with +Y up, +X is on your left. */
export function turnVector(t: Turn): THREE.Vector3 {
  switch (t) {
    case 'up':
      return V(0, 1, 0)
    case 'down':
      return V(0, -1, 0)
    case 'left':
      return V(1, 0, 0)
    case 'right':
      return V(-1, 0, 0)
  }
}

/** Centerline radius of an elbow. */
export function elbowCenterRadius(p: Elbow): number {
  if (p.profile.shape === 'round') return p.radius
  const across = p.turn === 'up' || p.turn === 'down' ? p.profile.h : p.profile.w
  return p.radius + across / 2
}

function elbow(p: Elbow): Built {
  const m = new Mesh()
  const th = (Math.max(1, Math.min(180, p.angle)) * Math.PI) / 180
  const b = turnVector(p.turn)
  const Z = V(0, 0, 1)
  const n = new THREE.Vector3().crossVectors(Z, b) // bend axis
  const R = elbowCenterRadius(p)
  const C = b.clone().multiplyScalar(R)
  const rot = (phi: number) => new THREE.Matrix4().makeRotationAxis(n, phi)
  const tangent = (phi: number) => Z.clone().multiplyScalar(Math.cos(phi)).addScaledVector(b, Math.sin(phi))
  const arcPoint = (phi: number) => V(0, 0, 0).sub(C).applyMatrix4(rot(phi)).add(C)
  const o = outline(p.profile)

  if (p.profile.shape === 'round' && p.gores >= 2) {
    // Gored elbow: straight pieces cut on miter planes. End pieces are half
    // pieces; the joint planes all pass through the bend axis.
    const g = p.gores
    const full = th / (g - 1)
    const joints = [0]
    for (let i = 0; i < g - 1; i++) joints.push(full / 2 + i * full)
    joints.push(th)
    const r = p.profile.d / 2
    for (let i = 0; i < g; i++) {
      const alpha = i === 0 ? 0 : i === g - 1 ? th : full / 2 + (i - 0.5) * full
      const t = tangent(alpha)
      const base = arcPoint(alpha)
      const e2 = new THREE.Vector3().crossVectors(n, t)
      const start: THREE.Vector3[] = []
      const end: THREE.Vector3[] = []
      for (let k = 0; k <= ROUND_SEGS; k++) {
        const beta = (k / ROUND_SEGS) * Math.PI * 2
        const q0 = base.clone().addScaledVector(n, r * Math.cos(beta)).addScaledVector(e2, r * Math.sin(beta))
        const cut = (phi: number) => {
          const tp = tangent(phi)
          const s = C.clone().sub(q0).dot(tp) / t.dot(tp)
          return q0.clone().addScaledVector(t, s)
        }
        start.push(cut(joints[i]))
        end.push(cut(joints[i + 1]))
      }
      m.strip(start, end)
    }
  } else {
    const segs = Math.max(8, Math.ceil(th / (Math.PI / 36)))
    const ring = (phi: number) =>
      o.map(([x, y]) => V(x, y, 0).sub(C).applyMatrix4(rot(phi)).add(C))
    for (let i = 0; i < segs; i++) m.strip(ring((th * i) / segs), ring((th * (i + 1)) / segs))
  }

  const up = V(0, 1, 0).applyMatrix4(rot(th))
  return {
    geometry: m.geometry(),
    ports: [inlet(p.profile), { key: 'out', dir: 'out', matrix: frame(arcPoint(th), tangent(th), up), profile: p.profile }],
    drawing: new THREE.Matrix4(),
  }
}

interface FaceAxes {
  n: THREE.Vector3
  u: THREE.Vector3
  v: THREE.Vector3
  du: number
  dv: number
  center: THREE.Vector3
}

/** Face axes of a W×H×L box centered on the origin. u = v × n. */
export function faceAxes(face: Face, w: number, h: number, l: number): FaceAxes {
  switch (face) {
    case 'front':
      return { n: V(0, 0, 1), v: V(0, 1, 0), u: V(1, 0, 0), du: w, dv: h, center: V(0, 0, l / 2) }
    case 'back':
      return { n: V(0, 0, -1), v: V(0, 1, 0), u: V(-1, 0, 0), du: w, dv: h, center: V(0, 0, -l / 2) }
    case 'right':
      return { n: V(1, 0, 0), v: V(0, 1, 0), u: V(0, 0, -1), du: l, dv: h, center: V(w / 2, 0, 0) }
    case 'left':
      return { n: V(-1, 0, 0), v: V(0, 1, 0), u: V(0, 0, 1), du: l, dv: h, center: V(-w / 2, 0, 0) }
    case 'top':
      return { n: V(0, 1, 0), v: V(0, 0, -1), u: V(1, 0, 0), du: w, dv: l, center: V(0, h / 2, 0) }
    case 'bottom':
      return { n: V(0, -1, 0), v: V(0, 0, 1), u: V(1, 0, 0), du: w, dv: l, center: V(0, -h / 2, 0) }
  }
}

/**
 * A flat flange around an open face (at the end of its collar, if it has one):
 * turned in, it's a lip over the opening; turned out, it sticks out past the box.
 */
function flangeFrame(f: FaceAxes, width: number, dir: 'in' | 'out', collar: number): THREE.BufferGeometry {
  const rectPath = (w: number, h: number, path: THREE.Path, cw: boolean) => {
    const pts: [number, number][] = [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ]
    if (cw) pts.reverse()
    path.moveTo(...pts[0])
    for (const p of pts.slice(1)) path.lineTo(...p)
    path.closePath()
  }
  const grow = dir === 'out' ? width : 0
  const shrink = dir === 'in' ? width : 0
  const outer = new THREE.Shape()
  rectPath(f.du + 2 * grow, f.dv + 2 * grow, outer, false)
  const hole = new THREE.Path()
  rectPath(Math.max(0.25, f.du - 2 * shrink), Math.max(0.25, f.dv - 2 * shrink), hole, true)
  outer.holes.push(hole)
  const g = new THREE.ShapeGeometry(outer)
  g.applyMatrix4(new THREE.Matrix4().makeBasis(f.u, f.v, f.n).setPosition(f.center.clone().addScaledVector(f.n, collar)))
  return g
}

/** The size of an opening (a full face takes the face's size). */
export function openingProfile(b: Box, o: Opening): Profile {
  if (!o.full) return o.profile
  const f = faceAxes(o.face, b.w, b.h, b.l)
  return { shape: 'rect', w: f.du, h: f.dv }
}

/**
 * A box on its own is built in its own axes (width X, height Y, depth Z,
 * centered on the origin) and every opening is an outlet. A box hung on
 * another piece is turned so its first opening is the inlet at the origin.
 */
/**
 * Spacers inside an opening (open face or rectangle): flat plates on edge spanning the short way,
 * as many as asked for, spread evenly along the long way.
 * Positions are plate centers in face coordinates along the long side.
 */
export function spacerLayout(b: Box, o: Opening) {
  const count = Math.round(o.spacers ?? 0)
  if (count <= 0 || (!o.full && o.profile.shape !== 'rect')) return null
  const f = faceAxes(o.face, b.w, b.h, b.l)
  const [w, h] = o.full ? [f.du, f.dv] : [o.profile.shape === 'round' ? o.profile.d : o.profile.w, o.profile.shape === 'round' ? o.profile.d : o.profile.h]
  const [cu, cv] = o.full ? [0, 0] : [o.u, o.v]
  const alongU = w >= h
  const long = alongU ? w : h
  const across = alongU ? h : w
  const depthIn = Math.abs(f.n.x) * b.w + Math.abs(f.n.y) * b.h + Math.abs(f.n.z) * b.l
  // a hole with a collar: the spacers sit in the collar, flush with its open end, never past the face
  const inCollar = !o.full && o.collar > 0
  const strap = Math.min(inCollar ? o.collar : depthIn - 0.05, Math.max(0.25, o.spacerWidth ?? 1))
  const n = count
  const pitch = long / (n + 1)
  const c0 = alongU ? cu : cv
  const at = Array.from({ length: n }, (_, i) => c0 - long / 2 + pitch * (i + 1))
  return { n, pitch, long, across, strap, alongU, at, center: [cu, cv] as [number, number], inCollar }
}

/** The way a box's brake bends run: what's set, or its longest side. */
export function bendAxis(p: Box): 'w' | 'h' | 'l' {
  if (p.bendAlong) return p.bendAlong
  return p.w > p.l && p.w >= p.h ? 'w' : p.h > p.l && p.h > p.w ? 'h' : 'l'
}

const FACE_NORMALS: [Face, THREE.Vector3][] = [
  ['front', new THREE.Vector3(0, 0, 1)],
  ['back', new THREE.Vector3(0, 0, -1)],
  ['right', new THREE.Vector3(1, 0, 0)],
  ['left', new THREE.Vector3(-1, 0, 0)],
  ['top', new THREE.Vector3(0, 1, 0)],
  ['bottom', new THREE.Vector3(0, -1, 0)],
]
const faceOf = (d: THREE.Vector3): Face => FACE_NORMALS.find(([, n]) => n.dot(d) > 0.9)![0]

/**
 * Rounded brake bends: which of a box's edges are bent and how round.
 * A bend joins two faces that both have metal; an open face has nothing to bend to.
 */
export function boxBends(p: Box) {
  const axisKey = bendAxis(p)
  const axis = axisKey === 'w' ? new THREE.Vector3(1, 0, 0) : axisKey === 'h' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
  const half = (d: THREE.Vector3) => Math.abs(d.x) * (p.w / 2) + Math.abs(d.y) * (p.h / 2) + Math.abs(d.z) * (p.l / 2)
  const open = (f: Face) => p.openings.some((o) => o.face === f && o.full && !o.blank)
  const sides = FACE_NORMALS.filter(([, n]) => Math.abs(n.dot(axis)) < 0.5)
  const crossing = sides.map(([, n]) => half(n) * 2)
  const r = Math.max(0, Math.min(p.radius ?? 0, ...crossing.map((d) => d / 2 - 0.01)))
  const bent = (a: THREE.Vector3, b: THREE.Vector3) =>
    r > 0 && Math.abs(a.dot(axis)) < 0.5 && Math.abs(b.dot(axis)) < 0.5 && Math.abs(a.dot(b)) < 0.5 && !open(faceOf(a)) && !open(faceOf(b))
  return { r, axis, half, bent }
}

/** The cut for an opening, in its face's coordinates. */
function holePath(o: Opening): THREE.Path {
  const hole = new THREE.Path()
  if (o.profile.shape === 'round') hole.absarc(o.u, o.v, o.profile.d / 2, 0, Math.PI * 2, true)
  else {
    const { w, h } = o.profile
    hole.moveTo(o.u - w / 2, o.v - h / 2)
    hole.lineTo(o.u - w / 2, o.v + h / 2)
    hole.lineTo(o.u + w / 2, o.v + h / 2)
    hole.lineTo(o.u + w / 2, o.v - h / 2)
    hole.closePath()
  }
  return hole
}

function box(p: Box): Built {
  const m = new Mesh()
  const faces: Face[] = ['front', 'back', 'left', 'right', 'top', 'bottom']
  const ports: Port[] = []
  const hasInlet = p.parentId !== null && p.openings.length > 0
  const shaped = isShaped(p)
  // a custom shape is brake-formed with sharp corners
  const bends = boxBends(shaped ? { ...p, radius: 0 } : p)
  const { r } = bends
  for (const face of faces) {
    const f = faceAxes(face, p.w, p.h, p.l)
    const here = p.openings.filter((o) => o.face === face)
    const toBox = new THREE.Matrix4().makeBasis(f.u, f.v, f.n).setPosition(f.center)
    if (shaped && !here.some((o) => o.full && !o.blank)) {
      // a custom shape: the top and bottom follow the outline, each side keeps the stretches that still have metal
      const face2 = (pts: [number, number][]) => {
        const shape = new THREE.Shape()
        pts.forEach(([a, c], i) => (i === 0 ? shape.moveTo(a, c) : shape.lineTo(a, c)))
        shape.closePath()
        return shape
      }
      const pieces: { shape: THREE.Shape; has: (o: Opening) => boolean }[] = []
      if (face === 'top' || face === 'bottom') {
        const pts = dedupe(outlineOf(p)).map(([x, z]) => [x, face === 'top' ? -z : z] as [number, number])
        pieces.push({ shape: face2(pts), has: () => true })
      } else
        for (const [u0, u1] of sideSpans(p, face))
          pieces.push({
            shape: face2([
              [u0, -f.dv / 2],
              [u1, -f.dv / 2],
              [u1, f.dv / 2],
              [u0, f.dv / 2],
            ]),
            has: (o) => o.u >= u0 - 1e-3 && o.u <= u1 + 1e-3,
          })
      for (const { shape, has } of pieces) {
        for (const o of here) if (!o.blank && !o.full && has(o)) shape.holes.push(holePath(o))
        const g = new THREE.ShapeGeometry(shape, 24)
        g.applyMatrix4(toBox)
        m.add(g)
      }
    } else if (!here.some((o) => o.full && !o.blank)) {
      const shape = new THREE.Shape()
      const isEnd = Math.abs(f.n.dot(bends.axis)) > 0.5
      const U = f.du / 2
      const Vh = f.dv / 2
      if (isEnd) {
        // end face: round corners where the bends meet it
        const corner = (su: number, sv: number) => bends.bent(f.u.clone().multiplyScalar(su), f.v.clone().multiplyScalar(sv))
        const pts: [number, number, number, number][] = [
          [1, -1, -Math.PI / 2, 0],
          [1, 1, 0, Math.PI / 2],
          [-1, 1, Math.PI / 2, Math.PI],
          [-1, -1, Math.PI, (3 * Math.PI) / 2],
        ]
        pts.forEach(([su, sv, a0, a1], i) => {
          if (corner(su, sv)) {
            const cx = su * (U - r)
            const cy = sv * (Vh - r)
            if (i === 0) shape.moveTo(cx + r * Math.cos(a0), cy + r * Math.sin(a0))
            else shape.lineTo(cx + r * Math.cos(a0), cy + r * Math.sin(a0))
            shape.absarc(cx, cy, r, a0, a1, false)
          } else if (i === 0) shape.moveTo(su * U, sv * Vh)
          else shape.lineTo(su * U, sv * Vh)
        })
      } else {
        // side face: the flat stops where a bend starts
        const cut = (d: THREE.Vector3) => (bends.bent(f.n, d) ? r : 0)
        const u0 = -U + cut(f.u.clone().negate())
        const u1 = U - cut(f.u)
        const v0 = -Vh + cut(f.v.clone().negate())
        const v1 = Vh - cut(f.v)
        shape.moveTo(u0, v0)
        shape.lineTo(u1, v0)
        shape.lineTo(u1, v1)
        shape.lineTo(u0, v1)
      }
      shape.closePath()
      for (const o of here) if (!o.blank && !o.full) shape.holes.push(holePath(o))
      const g = new THREE.ShapeGeometry(shape, 24)
      g.applyMatrix4(toBox)
      m.add(g)
    }
    for (const o of here) {
      const prof = openingProfile(p, o)
      const facePt = f.center.clone().addScaledVector(f.u, o.full ? 0 : o.u).addScaledVector(f.v, o.full ? 0 : o.v)
      const out = frame(facePt, f.n, f.v)
      const ol = outline(prof)
      if (o.collar > 0) m.strip(at(out, ol, 0), at(out, ol, o.collar))
      const tip = facePt.clone().addScaledVector(f.n, o.collar)
      const isInlet = hasInlet && o.id === p.openings[0].id
      // The joining face of a box set on another box: its flange rests one sheet off the edge,
      // on top of the other box's skin, or under it once the box is sunk in.
      const isJoin = isInlet && !!o.full
      const sp = isJoin ? null : spacerLayout(p, o)
      if (sp) {
        // spacers inside: flat plates on edge, spanning the two long walls and running in with the air
        for (const c of sp.at) {
          const g = new THREE.PlaneGeometry(Math.max(0.05, sp.across - 0.08), sp.strap)
          // plate lies in (across, n): build it in XY, then turn so X = across and Y = into the box
          const across = sp.alongU ? f.v : f.u
          const basis = new THREE.Matrix4().makeBasis(across, f.n.clone().negate(), across.clone().cross(f.n.clone().negate()))
          const at = f.center
            .clone()
            .addScaledVector(f.u, sp.alongU ? c : sp.center[0])
            .addScaledVector(f.v, sp.alongU ? sp.center[1] : c)
            .addScaledVector(f.n, sp.inCollar ? o.collar - 0.02 - sp.strap / 2 : -0.02 - sp.strap / 2)
          basis.setPosition(at)
          g.applyMatrix4(basis)
          m.add(g)
        }
      }
      if (o.full && o.flange && o.flange > 0) m.add(flangeFrame(f, o.flange, o.flangeDir ?? (isJoin ? 'out' : 'in'), isJoin ? -0.04 : o.collar))
      ports.push({
        key: isInlet ? 'in' : o.id,
        dir: isInlet ? 'in' : 'out',
        matrix: isInlet ? frame(tip, f.n.clone().negate(), f.v) : frame(tip, f.n, f.v),
        profile: prof,
      })
    }
  }
  // the walls a custom shape cut at an angle or set in: plain flat panels
  if (shaped)
    for (const w of walls(p)) {
      if (w.face) continue
      const n = wallNormal(p, w)
      const v = new THREE.Vector3(0, 1, 0)
      const u = v.clone().cross(n)
      const a = new THREE.Vector3(w.a[0], 0, w.a[1])
      const c = new THREE.Vector3(w.b[0], 0, w.b[1])
      const len = a.distanceTo(c)
      const shape = new THREE.Shape()
      shape.moveTo(-len / 2, -p.h / 2)
      shape.lineTo(len / 2, -p.h / 2)
      shape.lineTo(len / 2, p.h / 2)
      shape.lineTo(-len / 2, p.h / 2)
      shape.closePath()
      const g = new THREE.ShapeGeometry(shape)
      g.applyMatrix4(new THREE.Matrix4().makeBasis(u, v, n).setPosition(a.add(c).multiplyScalar(0.5)))
      m.add(g)
    }
  // the bends themselves: a quarter round along each bent edge
  if (r > 0) {
    const sides = FACE_NORMALS.map(([, n]) => n).filter((n) => Math.abs(n.dot(bends.axis)) < 0.5)
    const A = bends.half(bends.axis)
    const steps = Math.max(4, Math.min(16, Math.round(r * 4)))
    for (let i = 0; i < sides.length; i++)
      for (let j = i + 1; j < sides.length; j++) {
        const [n1, n2] = [sides[i], sides[j]]
        if (!bends.bent(n1, n2)) continue
        const c = n1.clone().multiplyScalar(bends.half(n1) - r).addScaledVector(n2, bends.half(n2) - r)
        const arc = (z: number) =>
          Array.from({ length: steps + 1 }, (_, k) => {
            const t = (k / steps) * (Math.PI / 2)
            return c.clone().addScaledVector(n1, r * Math.cos(t)).addScaledVector(n2, r * Math.sin(t)).addScaledVector(bends.axis, z)
          })
        let a = arc(-A)
        let b = arc(A)
        // keep the outside facing out
        const probe = a[1].clone().sub(a[0]).cross(b[1].clone().sub(a[0]))
        if (probe.dot(a[0].clone().sub(c).projectOnPlane(bends.axis)) < 0) [a, b] = [b, a]
        m.strip(a, b)
      }
  }
  ports.sort((a, b) => (a.dir === 'in' ? -1 : b.dir === 'in' ? 1 : 0))
  const geometry = m.geometry()
  if (!hasInlet) return { geometry, ports, drawing: new THREE.Matrix4() }
  const inletM = ports[0].matrix.clone()
  const inv = inletM.clone().invert()
  geometry.applyMatrix4(inv)
  for (const port of ports) port.matrix.premultiply(inv)
  return { geometry, ports, drawing: inletM }
}

function cap(p: Cap): Built {
  const m = new Mesh()
  const o = outline(p.profile)
  const I = new THREE.Matrix4()
  const skirt = 1.5
  m.strip(at(I, o, 0), at(I, o, skirt))
  const shape = new THREE.Shape(o.map(([x, y]) => new THREE.Vector2(x, y)))
  const g = new THREE.ShapeGeometry(shape)
  g.translate(0, 0, skirt)
  m.add(g)
  return { geometry: m.geometry(), ports: [inlet(p.profile)], drawing: new THREE.Matrix4() }
}

export function build(p: Piece): Built {
  switch (p.kind) {
    case 'straight':
      return straight(p)
    case 'transition':
      return transition(p)
    case 'elbow':
      return elbow(p)
    case 'box':
      return box(p)
    case 'cap':
      return cap(p)
  }
}
