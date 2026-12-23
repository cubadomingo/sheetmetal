// Small 3D pictures of designs for the project pages: one hidden renderer draws every card's picture, the
// same way the editor shades the metal, and keeps it until the design changes.
import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { bounds, place } from './assembly'
import { contentKey } from './storage'
import type { Design } from './types'

const METAL = '#c4cad0'
const INSIDE = '#2a9d8f'
const W = 480
const H = 300

let renderer: THREE.WebGLRenderer | null = null
const cache = new Map<string, string>()

/** A PNG data URL of the design seen from the front right and above; null when there is nothing to draw. */
export function thumbnail(d: Design): string | null {
  if (!d.pieces.length) return null
  const key = contentKey(d)
  const hit = cache.get(key)
  if (hit) return hit
  try {
    renderer ??= new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(1)
    renderer.setSize(W, H, false)
  } catch {
    return null
  }
  const scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight('#ffffff', '#8a939c', 1.6))
  const sun = new THREE.DirectionalLight('#ffffff', 1.6)
  sun.position.set(60, 120, 80)
  const fill = new THREE.DirectionalLight('#ffffff', 0.6)
  fill.position.set(-80, 40, -60)
  scene.add(sun, fill)

  const outside = new THREE.MeshStandardMaterial({ color: METAL, metalness: 0.3, roughness: 0.45, side: THREE.FrontSide })
  const inside = new THREE.MeshStandardMaterial({ color: INSIDE, metalness: 0.1, roughness: 0.7, side: THREE.BackSide })
  const edgeMat = new THREE.LineBasicMaterial({ color: '#4b5157' })
  const trash: { dispose: () => void }[] = [outside, inside, edgeMat]
  const placed = place(d)
  for (const pl of placed.values()) {
    const g = toCreasedNormals(pl.built.geometry.clone(), (35 * Math.PI) / 180)
    const edges = new THREE.EdgesGeometry(pl.built.geometry, 25)
    trash.push(g, edges)
    for (const obj of [new THREE.Mesh(g, outside), new THREE.Mesh(g, inside), new THREE.LineSegments(edges, edgeMat)]) {
      obj.matrixAutoUpdate = false
      obj.matrix.copy(pl.world)
      scene.add(obj)
    }
  }

  // frame it like the editor's Fit
  const b = bounds(placed)
  const c = b.getCenter(new THREE.Vector3())
  const r = Math.max(6, b.getSize(new THREE.Vector3()).length() / 2)
  const cam = new THREE.PerspectiveCamera(32, W / H, 1, 10)
  const half = (cam.fov * Math.PI) / 360
  const dist = r / Math.sin(Math.min(half, Math.atan(Math.tan(half) * cam.aspect)))
  cam.position.copy(c).addScaledVector(new THREE.Vector3(0.9, 0.7, 1.1).normalize(), dist)
  cam.near = dist / 100
  cam.far = dist * 20
  cam.updateProjectionMatrix()
  cam.lookAt(c)

  renderer.setClearColor(0x000000, 0)
  renderer.render(scene, cam)
  const url = renderer.domElement.toDataURL('image/png')
  trash.forEach((t) => t.dispose())
  cache.set(key, url)
  return url
}
