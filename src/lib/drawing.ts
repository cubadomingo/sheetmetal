import * as THREE from 'three'
import { layout } from './boxedit'
import { openingNumber, profileText } from './defaults'
import { faceAxes, type Built } from './geometry'
import { fmtIn } from './units'
import { words, type Lang, type Words } from './i18n'
import type { Box, Face, Piece } from './types'

export type Seg = [number, number, number, number]

export interface View {
  name: string
  segs: Seg[]
  /** bounds in drawing units (inches) */
  minX: number
  maxX: number
  minY: number
  maxY: number
  /** Box views: the box body (collars left out), for the overall sizes. */
  body?: { minX: number; maxX: number; minY: number; maxY: number }
  /** Box views: openings on the face you're looking at, located from its edges. */
  /** Box views: the face you're looking at is left open. */
  open?: boolean
  holes?: { n: number; x: number; y: number; across: number; up: number; text: string }[]
}

interface ViewDef {
  name: string
  face?: Face
  /** world-to-paper: horizontal and vertical axes, and the line of sight */
  h: THREE.Vector3
  v: THREE.Vector3
  look: THREE.Vector3
}

const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)
const Z = new THREE.Vector3(0, 0, 1)

const BOX_VIEWS: { face: Face; name: keyof Words; always: boolean }[] = [
  { face: 'front', name: 'viewFront', always: true },
  { face: 'right', name: 'viewRight', always: true },
  { face: 'top', name: 'viewTop', always: true },
  { face: 'back', name: 'viewBack', always: false },
  { face: 'left', name: 'viewLeft', always: false },
  { face: 'bottom', name: 'viewBottom', always: false },
]

function viewDefs(p: Piece, w: Words): ViewDef[] {
  if (p.kind === 'box')
    // Each face is drawn as you'd see it standing in front of it, all six of
    // them, so the shop never has to guess what a face it can't see looks like.
    return BOX_VIEWS.map((v) => {
      const f = faceAxes(v.face, 2, 2, 2)
      return { name: w[v.name], face: v.face, h: f.u, v: f.v, look: f.n }
    })
  return [
    { name: w.viewSide, h: Z, v: Y, look: X },
    { name: w.viewTopAir, h: Z, v: X, look: Y },
    { name: w.viewEnd, h: X, v: Y, look: Z },
  ]
}

const key = (v: THREE.Vector3) => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`

interface Edges {
  g: THREE.BufferGeometry
  verts: THREE.Vector3[]
  /** sharp, open and sheet-to-sheet edges: always drawn */
  fixed: { a: THREE.Vector3; b: THREE.Vector3 }[]
  /** edges on a curved surface: drawn only where they make the outline */
  smooth: { a: number; b: number; n1: THREE.Vector3; n2: THREE.Vector3 }[]
}

/** Merged geometry numbers each part's sheets from part * 10000 (see mergedBuilt). */
const partOf = (sheet: number) => Math.floor(sheet / 10000)

/**
 * The edges of a piece. Where a box set into it lines up flat with it (a
 * flush end, say), the metal is one surface: the line between them is left
 * out, so the piece reads as the one piece it is.
 */
function edgesOf(built: Built, toDrawing = true): Edges {
  const g = toDrawing ? built.geometry.clone().applyMatrix4(built.drawing) : built.geometry.clone()
  const pos = g.getAttribute('position')
  const verts: THREE.Vector3[] = []
  const ids = new Map<string, number>()
  const vid = (v: THREE.Vector3) => {
    const k = key(v)
    let i = ids.get(k)
    if (i === undefined) {
      i = verts.length
      verts.push(v.clone())
      ids.set(k, i)
    }
    return i
  }
  const sheetAttr = g.getAttribute('sheet')
  const sheets: number[] = []
  const normals: THREE.Vector3[] = []
  const tris: [number, number, number][] = []
  const edges = new Map<string, { a: number; b: number; faces: number[] }>()
  const tmp = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  for (let t = 0; t < pos.count; t += 3) {
    for (let k = 0; k < 3; k++) tmp[k].fromBufferAttribute(pos, t + k)
    const tri: [number, number, number] = [vid(tmp[0]), vid(tmp[1]), vid(tmp[2])]
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue
    const n = new THREE.Vector3().subVectors(tmp[1], tmp[0]).cross(new THREE.Vector3().subVectors(tmp[2], tmp[0])).normalize()
    const f = normals.length
    normals.push(n)
    tris.push(tri)
    sheets.push(sheetAttr ? sheetAttr.getX(t) : 0)
    for (let k = 0; k < 3; k++) {
      const a = tri[k]
      const b = tri[(k + 1) % 3]
      const ek = a < b ? `${a}_${b}` : `${b}_${a}`
      const e = edges.get(ek)
      if (e) e.faces.push(f)
      else edges.set(ek, { a, b, faces: [f] })
    }
  }
  const multi = new Set(sheets.map(partOf)).size > 1

  // Flat surfaces by plane, to find where one part's face carries on in another's.
  const planeKey = (n: THREE.Vector3, p: THREE.Vector3) =>
    `${Math.round(n.x * 100)},${Math.round(n.y * 100)},${Math.round(n.z * 100)},${Math.round(n.dot(p) * 100)}`
  const planes = new Map<string, number[]>()
  if (multi)
    tris.forEach((t, f) => {
      const k = planeKey(normals[f], verts[t[0]])
      const l = planes.get(k)
      if (l) l.push(f)
      else planes.set(k, [f])
    })
  const tri3 = new THREE.Triangle()
  /** Some other part's metal lies flat at this point, in the same plane as face f. */
  const continues = (f: number, q: THREE.Vector3) => {
    const list = planes.get(planeKey(normals[f], verts[tris[f][0]]))
    if (!list) return false
    for (const o of list) {
      if (partOf(sheets[o]) === partOf(sheets[f])) continue
      const t = tris[o]
      tri3.set(verts[t[0]], verts[t[1]], verts[t[2]])
      if (tri3.containsPoint(q)) return true
    }
    return false
  }

  const crease = Math.cos((25 * Math.PI) / 180)
  const fixed: { a: THREE.Vector3; b: THREE.Vector3 }[] = []
  const smooth: { a: number; b: number; n1: THREE.Vector3; n2: THREE.Vector3 }[] = []
  for (const e of edges.values()) {
    const A = verts[e.a]
    const B = verts[e.b]
    if (e.faces.length === 2) {
      const [f1, f2] = e.faces
      const n1 = normals[f1]
      const n2 = normals[f2]
      // two parts meeting flat: one surface, no line
      if (multi && n1.dot(n2) > 0.999 && partOf(sheets[f1]) !== partOf(sheets[f2])) continue
      if (Math.abs(n1.dot(n2)) < crease || sheets[f1] !== sheets[f2]) fixed.push({ a: A, b: B })
      else smooth.push({ a: e.a, b: e.b, n1, n2 })
      continue
    }
    if (!multi || e.faces.length !== 1) {
      fixed.push({ a: A, b: B })
      continue
    }
    // An edge of one face only: keep the stretches where the metal really ends,
    // drop those where another part's face carries straight on.
    const f = e.faces[0]
    const t = tris[f]
    const c = verts[t[0]].clone().add(verts[t[1]]).add(verts[t[2]]).divideScalar(3)
    const dir = B.clone().sub(A)
    const len = dir.length()
    const out = normals[f].clone().cross(dir).normalize()
    if (out.dot(c.clone().sub(A)) > 0) out.negate()
    const n = Math.min(200, Math.max(1, Math.ceil(len / 0.25)))
    let start = -1
    for (let i = 0; i <= n; i++) {
      const keep = i < n && !continues(f, A.clone().lerp(B, (i + 0.5) / n).addScaledVector(out, 0.01))
      if (keep && start < 0) start = i
      if (!keep && start >= 0) {
        fixed.push({ a: A.clone().lerp(B, start / n), b: A.clone().lerp(B, i / n) })
        start = -1
      }
    }
  }

  return { g, verts, fixed, smooth }
}

/** The lines the 3D view draws for a piece (all its parts together), in its own coordinates. */
export function pieceLines(built: Built): THREE.BufferGeometry {
  const { verts, fixed, smooth } = edgesOf(built, false)
  const pts: number[] = []
  for (const e of fixed) pts.push(e.a.x, e.a.y, e.a.z, e.b.x, e.b.y, e.b.z)
  // like EdgesGeometry: bends sharper than the crease angle, not the facets of a curve
  for (const e of smooth)
    if (e.n1.dot(e.n2) < Math.cos((25 * Math.PI) / 180)) pts.push(verts[e.a].x, verts[e.a].y, verts[e.a].z, verts[e.b].x, verts[e.b].y, verts[e.b].z)
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return out
}

/**
 * Line drawing of a piece: sharp edges, open edges, and the outline
 * (silhouette) seen from each view. All lines drawn, nothing hidden.
 */
/** joints: holes in this box that another box sits in (true = marked only, not cut). */
export function drawViews(p: Piece, built: Built, joints: Map<string, boolean> = new Map(), lang: Lang = 'en'): View[] {
  const { verts, fixed, smooth } = edgesOf(built)
  const w = words(lang)
  return viewDefs(p, w).map((d) => {
    const segs: Seg[] = []
    const proj = (p: THREE.Vector3): [number, number] => [p.dot(d.h), p.dot(d.v)]
    const push = (a: THREE.Vector3, b: THREE.Vector3) => {
      const [x1, y1] = proj(a)
      const [x2, y2] = proj(b)
      if (Math.hypot(x2 - x1, y2 - y1) > 1e-4) segs.push([x1, y1, x2, y2])
    }
    for (const e of fixed) push(e.a, e.b)
    // Outline: where the surface turns from facing you to facing away
    // (a face seen exactly edge-on counts as its own side).
    const side = (n: THREE.Vector3) => {
      const t = n.dot(d.look)
      return t > 1e-6 ? 1 : t < -1e-6 ? -1 : 0
    }
    for (const e of smooth) if (side(e.n1) !== side(e.n2)) push(verts[e.a], verts[e.b])
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const [x1, y1, x2, y2] of segs) {
      minX = Math.min(minX, x1, x2)
      maxX = Math.max(maxX, x1, x2)
      minY = Math.min(minY, y1, y2)
      maxY = Math.max(maxY, y1, y2)
    }
    const view: View = { name: d.name, segs, minX, maxX, minY, maxY }
    if (p.kind === 'box' && d.face) {
      const f = faceAxes(d.face, p.w, p.h, p.l)
      view.body = { minX: -f.du / 2, maxX: f.du / 2, minY: -f.dv / 2, maxY: f.dv / 2 }
      view.open = p.openings.some((o) => o.face === d.face && o.full && !o.blank)
      view.holes = p.openings
        .map((o) => ({ o, n: openingNumber(p, o.id) }))
        .filter(({ o, n }) => o.face === d.face && n > 0)
        .map(({ o, n }) => {
          const at = layout(p, o)
          const j = joints.get(o.id)
          const pt = profileText(o.profile, lang)
          const es = lang === 'es'
          const text = j === undefined ? pt : j ? `${pt} ${es ? 'caja, sin corte' : 'box, no cut'}` : `${pt} ${es ? 'corte, caja' : 'cut, box'}`
          return { n, x: o.u, y: o.v, across: at.across, up: at.up, text }
        })
    }
    return view
  })
}

// ---------- isometric ----------

/** Seen from the front-right-top corner: X runs down-right, Z (front) down-left, Y straight up. */
const ISO_H = new THREE.Vector3(1, 0, -1).normalize()
const ISO_V = new THREE.Vector3(-1, 2, -1).normalize()
const ISO_LOOK = new THREE.Vector3(1, 1, 1).normalize()

export type Pt = [number, number]

export interface IsoDim {
  /** ends of the measured edge, on paper */
  a: Pt
  b: Pt
  /** which way (on paper, unit length) the dimension stands off the edge */
  off: Pt
  text: string
  /** a box set into the piece, not the piece itself */
  part?: boolean
}

export interface IsoView {
  name: string
  /** visible lines only */
  segs: Seg[]
  minX: number
  maxX: number
  minY: number
  maxY: number
  dims: IsoDim[]
  /** opening numbers, where you can see the opening */
  tags: { n: number; at: Pt }[]
  /** labels on boxes set into the piece: a leader from `at` pointing `dir` (unit, paper) */
  callouts: { at: Pt; dir: Pt; text: string }[]
  /** faces left fully open that you can see: their outline on paper, marked so nobody reads them as metal */
  openFaces: Pt[][]
}

/** A box in the piece's own axes: the piece itself, or one set into it. */
export interface IsoBox {
  min: THREE.Vector3
  max: THREE.Vector3
  part?: boolean
  /** written next to it with a leader, e.g. its name and size */
  label?: string
  /** the axis (0 x, 1 y, 2 z) it sticks out along: always dimensioned, however short */
  outAxis?: number
}

/** Sides of a box set into the piece shorter than this get no dimension line (its label has them). */
const PART_DIM_MIN = 8

const isoPt = (v: THREE.Vector3): Pt => [v.dot(ISO_H), v.dot(ISO_V)]

/**
 * Isometric line drawing with hidden lines taken out, the overall sizes of
 * the box (and of each box set into it), and the opening numbers.
 */
export function isoView(p: Piece, built: Built, parts: IsoBox[] = [], lang: Lang = 'en', joints: Set<string> = new Set()): IsoView {
  const { g, verts, fixed, smooth } = edgesOf(built)
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  mesh.updateMatrixWorld()
  const ray = new THREE.Raycaster()
  const toEye = ISO_LOOK.clone()
  /** Nothing between this point and the eye. */
  const seen = (pt: THREE.Vector3) => {
    ray.set(pt.clone().addScaledVector(toEye, 0.03), toEye)
    return ray.intersectObject(mesh, false).length === 0
  }

  const segs: Seg[] = []
  const draw = (a: THREE.Vector3, b: THREE.Vector3) => {
    const [x1, y1] = isoPt(a)
    const [x2, y2] = isoPt(b)
    const len = Math.hypot(x2 - x1, y2 - y1)
    if (len < 1e-4) return
    // Check short stretches along the line; keep the runs you can see.
    const n = Math.min(80, Math.max(2, Math.ceil(len / 0.75)))
    let start = -1
    for (let i = 0; i <= n; i++) {
      const vis = i < n && seen(new THREE.Vector3().lerpVectors(a, b, (i + 0.5) / n))
      if (vis && start < 0) start = i
      if (!vis && start >= 0) {
        segs.push([x1 + ((x2 - x1) * start) / n, y1 + ((y2 - y1) * start) / n, x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n])
        start = -1
      }
    }
  }
  for (const e of fixed) draw(e.a, e.b)
  const side = (n: THREE.Vector3) => {
    const t = n.dot(ISO_LOOK)
    return t > 1e-6 ? 1 : t < -1e-6 ? -1 : 0
  }
  for (const e of smooth) if (side(e.n1) !== side(e.n2)) draw(verts[e.a], verts[e.b])

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const v of verts) {
    const [x, y] = isoPt(v)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }

  const dims: IsoDim[] = []
  const unit = (v: THREE.Vector3): Pt => {
    const [x, y] = isoPt(v)
    const l = Math.hypot(x, y) || 1
    return [x / l, y / l]
  }
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const center = isoPt(V(0, 0, 0))
  if (p.kind === 'box') {
    const [x0, x1, y0, y1, z0, z1] = [-p.w / 2, p.w / 2, -p.h / 2, p.h / 2, -p.l / 2, p.l / 2]
    // The usual three: width along the bottom front edge, depth along the
    // bottom right edge, height up the front left corner.
    dims.push({ a: isoPt(V(x0, y0, z1)), b: isoPt(V(x1, y0, z1)), off: unit(V(0, 0, 1)), text: fmtIn(p.w) })
    // depth on the right, unless a box merged onto the right side is in the way: then up the left top edge
    const onRight = parts.some((b) => b.part && b.min.x >= x1 - 0.05)
    if (onRight) dims.push({ a: isoPt(V(x0, y1, z1)), b: isoPt(V(x0, y1, z0)), off: unit(V(-1, 0, 0)), text: fmtIn(p.l) })
    else dims.push({ a: isoPt(V(x1, y0, z1)), b: isoPt(V(x1, y0, z0)), off: unit(V(1, 0, 0)), text: fmtIn(p.l) })
    dims.push({ a: isoPt(V(x0, y0, z1)), b: isoPt(V(x0, y1, z1)), off: unit(V(-1, 0, 0)), text: fmtIn(p.h) })
  }
  // Boxes set into it: each size on the edge you can see that sits furthest
  // out, standing off away from the piece.
  for (const b of parts) {
    const lo = [b.min.x, b.min.y, b.min.z]
    const hi = [b.max.x, b.max.y, b.max.z]
    const mid = b.min.clone().add(b.max).multiplyScalar(0.5)
    // each size of this box stands off a different way, so they don't pile up
    const used = new Set<string>()
    for (let axis = 0; axis < 3; axis++) {
      const size = hi[axis] - lo[axis]
      // short sides are in the label; a line would only crowd the drawing
      if (size < 0.05 || (size < PART_DIM_MIN && axis !== b.outAxis)) continue
      const others = [0, 1, 2].filter((k) => k !== axis)
      let best: { score: number; dim: IsoDim; key: string } | null = null
      for (const s1 of [0, 1])
        for (const s2 of [0, 1]) {
          const c = [0, 0, 0]
          c[others[0]] = s1 ? hi[others[0]] : lo[others[0]]
          c[others[1]] = s2 ? hi[others[1]] : lo[others[1]]
          const A = V(c[0], c[1], c[2])
          const B = A.clone()
          A.setComponent(axis, lo[axis])
          B.setComponent(axis, hi[axis])
          const m = A.clone().add(B).multiplyScalar(0.5)
          const out = m.clone().sub(mid).multiplyScalar(0.002)
          if (!seen(m.clone().add(out))) continue
          const [mx, my] = isoPt(m)
          const away: Pt = [mx - center[0], my - center[1]]
          // stand off along whichever of the other two axes points further from the piece
          let off: Pt = [0, 0]
          let offKey = ''
          let offScore = -Infinity
          for (const [k, sgn] of [
            [others[0], s1 ? 1 : -1],
            [others[1], s2 ? 1 : -1],
          ]) {
            const d = V(0, 0, 0)
            d.setComponent(k, sgn)
            const u = unit(d)
            const sc = u[0] * away[0] + u[1] * away[1] - (used.has(`${k}${sgn}`) ? 1e6 : 0)
            if (sc > offScore) {
              offScore = sc
              off = u
              offKey = `${k}${sgn}`
            }
          }
          const score = Math.hypot(away[0], away[1]) - (used.has(offKey) ? 1e6 : 0)
          if (!best || score > best.score) best = { score, key: offKey, dim: { a: isoPt(A), b: isoPt(B), off, text: fmtIn(size), part: true } }
        }
      if (best) {
        used.add(best.key)
        dims.push(best.dim)
      }
    }
  }

  const callouts: IsoView['callouts'] = []
  for (const b of parts) {
    if (!b.label) continue
    // from the corner of the box you can see that sits furthest out
    let best: { d: number; at: Pt; dir: Pt } | null = null
    const mid = b.min.clone().add(b.max).multiplyScalar(0.5)
    for (const x of [b.min.x, b.max.x])
      for (const y of [b.min.y, b.max.y])
        for (const z of [b.min.z, b.max.z]) {
          const c = V(x, y, z)
          if (!seen(c.clone().add(c.clone().sub(mid).multiplyScalar(0.002)))) continue
          const at = isoPt(c)
          const away: Pt = [at[0] - center[0], at[1] - center[1]]
          const d = Math.hypot(away[0], away[1])
          if (!best || d > best.d) best = { d, at, dir: [away[0] / (d || 1), away[1] / (d || 1)] }
        }
    if (best) callouts.push({ at: best.at, dir: best.dir, text: b.label })
  }

  const tags: { n: number; at: Pt }[] = []
  if (p.kind === 'box')
    for (const o of p.openings) {
      const n = openingNumber(p, o.id)
      // a hole an extension comes out of is the extension's: its label says so
      if (!n || joints.has(o.id)) continue
      const f = faceAxes(o.face, p.w, p.h, p.l)
      const c = f.center.clone().addScaledVector(f.u, o.u).addScaledVector(f.v, o.v).addScaledVector(f.n, (o.collar || 0) + 0.02)
      if (seen(c)) tags.push({ n, at: isoPt(c) })
    }

  const openFaces: Pt[][] = []
  if (p.kind === 'box')
    for (const o of p.openings) {
      if (!o.full || o.blank) continue
      const f = faceAxes(o.face, p.w, p.h, p.l)
      if (f.n.dot(ISO_LOOK) <= 0) continue
      openFaces.push(
        [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([a, b]) => isoPt(f.center.clone().addScaledVector(f.u, (a * f.du) / 2).addScaledVector(f.v, (b * f.dv) / 2))),
      )
    }

  mesh.material.dispose()
  return { name: words(lang).iso, segs, minX, maxX, minY, maxY, dims, tags, callouts, openFaces }
}

/** Corners of a box (in its own centered axes) mapped through m, as an axis-aligned box. */
export function boxBounds(b: Box, m: THREE.Matrix4): IsoBox {
  const out = new THREE.Box3()
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) out.expandByPoint(new THREE.Vector3((x * b.w) / 2, (y * b.h) / 2, (z * b.l) / 2).applyMatrix4(m))
  return { min: out.min, max: out.max }
}

const r16 = (x: number) => Math.round(x * 16) / 16

/**
 * How far a box set on a face sticks out of it, and how far it goes in (sinks),
 * measured in the parent's own axes. toParent: world -> parent box axes;
 * kidAxes: the kid's box axes -> world.
 */
export function reach(parent: Box, toParent: THREE.Matrix4, kid: Box, kidAxes: THREE.Matrix4, face: Face): { out: number; sink: number } {
  const b = boxBounds(kid, toParent.clone().multiply(kidAxes))
  const f = faceAxes(face, parent.w, parent.h, parent.l)
  const axis = [0, 1, 2].reduce((a, c) => (Math.abs(f.n.getComponent(c)) > Math.abs(f.n.getComponent(a)) ? c : a), 0)
  const sign = Math.sign(f.n.getComponent(axis))
  const half = Math.abs(f.center.getComponent(axis))
  const lo = b.min.getComponent(axis)
  const hi = b.max.getComponent(axis)
  const outer = sign > 0 ? hi : -lo
  const inner = sign > 0 ? lo : -hi
  return { out: r16(outer - half), sink: r16(Math.max(0, half - inner)) }
}

export interface IsoRender {
  /** triangles on paper: x, y and how near the eye (bigger = nearer), with their lit color */
  tris: { pts: [number, number, number][]; rgb: [number, number, number] }[]
  /** outline lines you can see */
  segs: Seg[]
  minX: number
  maxX: number
  minY: number
  maxY: number
}

// light from above, a little to the front and left: top brightest, front next, right side darkest
const LIGHT = new THREE.Vector3(-0.25, 1, 0.55).normalize()
const METAL = [206, 211, 217]
const shadeOf = (n: THREE.Vector3, inside: boolean): [number, number, number] => {
  const k = (0.42 + 0.58 * Math.max(0, n.dot(LIGHT))) * (inside ? 0.62 : 1)
  return METAL.map((v) => Math.round(Math.min(255, v * k))) as [number, number, number]
}

/**
 * A shaded isometric picture of the whole design as installed: what the app's
 * 3D view shows, for sheets made without a graphics card (the server's). Each
 * triangle is lit flat; inside faces (seen through an opening) are darker. The
 * caller paints them with a depth buffer, then the outline lines on top.
 */
export function isoRender(parts: { built: Built; world: THREE.Matrix4 }[]): IsoRender {
  const pos: number[] = []
  const sheet: number[] = []
  parts.forEach((pl, k) => {
    const g = pl.built.geometry.clone().applyMatrix4(pl.world)
    const a = g.getAttribute('position').array
    const s = g.getAttribute('sheet')
    for (let i = 0; i < a.length; i++) pos.push(a[i])
    for (let i = 0; i < a.length / 3; i++) sheet.push((s ? s.getX(i) : 0) + k * 10000)
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('sheet', new THREE.Float32BufferAttribute(sheet, 1))
  const built: Built = { geometry, ports: [], drawing: new THREE.Matrix4() }

  const tris: IsoRender['tris'] = []
  const p = geometry.getAttribute('position')
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  for (let i = 0; i + 2 < p.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, i + k)
    const n = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0]))
    if (n.lengthSq() < 1e-12) continue
    n.normalize()
    // metal is seen from both sides: a face turned away from the eye is its inside
    const inside = n.dot(ISO_LOOK) < 0
    if (inside) n.negate()
    tris.push({ pts: v.map((q) => [q.dot(ISO_H), q.dot(ISO_V), q.dot(ISO_LOOK)] as [number, number, number]), rgb: shadeOf(n, inside) })
  }

  // the outline: the same visible lines the isometric drawing uses
  const { g, verts, fixed, smooth } = edgesOf(built, false)
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  mesh.updateMatrixWorld()
  const ray = new THREE.Raycaster()
  const seen = (pt: THREE.Vector3) => {
    ray.set(pt.clone().addScaledVector(ISO_LOOK, 0.03), ISO_LOOK)
    return ray.intersectObject(mesh, false).length === 0
  }
  const segs: Seg[] = []
  const draw = (a: THREE.Vector3, b: THREE.Vector3) => {
    const [x1, y1] = isoPt(a)
    const [x2, y2] = isoPt(b)
    const len = Math.hypot(x2 - x1, y2 - y1)
    if (len < 1e-4) return
    const n = Math.min(80, Math.max(2, Math.ceil(len / 0.75)))
    let start = -1
    for (let i = 0; i <= n; i++) {
      const vis = i < n && seen(new THREE.Vector3().lerpVectors(a, b, (i + 0.5) / n))
      if (vis && start < 0) start = i
      if (!vis && start >= 0) {
        segs.push([x1 + ((x2 - x1) * start) / n, y1 + ((y2 - y1) * start) / n, x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n])
        start = -1
      }
    }
  }
  for (const e of fixed) draw(e.a, e.b)
  const side = (n: THREE.Vector3) => Math.sign(Math.round(n.dot(ISO_LOOK) * 1e6))
  for (const e of smooth) if (side(e.n1) !== side(e.n2)) draw(verts[e.a], verts[e.b])

  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const q of verts) {
    const [x, y] = isoPt(q)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return { tris, segs, minX, maxX, minY, maxY }
}
