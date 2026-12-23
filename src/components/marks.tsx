import { useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'

/**
 * Text that always faces the camera. By default it keeps its size on screen. With `world` (inches tall) it
 * reads like CAD text: it grows and shrinks with the zoom, kept between a readable and a modest size.
 */
export function Label({ text, position, bg = '#1f2328', fg = '#ffffff', size = 0.035, world, cad = false }: { text: string; position: THREE.Vector3; bg?: string; fg?: string; size?: number; world?: number; cad?: boolean }) {
  const { tex, aspect } = useMemo(() => {
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')!
    const font = cad ? '500 44px system-ui, sans-serif' : 'bold 44px system-ui, sans-serif'
    ctx.font = font
    const pad = cad ? 14 : 36
    const w = Math.ceil(ctx.measureText(text).width) + pad
    c.width = w
    c.height = 64
    ctx.font = font
    ctx.fillStyle = bg
    ctx.beginPath()
    ctx.roundRect(0, 0, w, 64, cad ? 4 : 14)
    ctx.fill()
    ctx.fillStyle = fg
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.fillText(text, w / 2, 34)
    const t = new THREE.CanvasTexture(c)
    t.colorSpace = THREE.SRGBColorSpace
    return { tex: t, aspect: w / 64 }
  }, [text, bg, fg, cad])
  useEffect(() => () => tex.dispose(), [tex])
  const ref = useRef<THREE.Sprite>(null)
  useFrame(({ camera }) => {
    if (!world || !ref.current) return
    const cam = camera as THREE.PerspectiveCamera
    const viewH = 2 * cam.position.distanceTo(position) * Math.tan((cam.fov * Math.PI) / 360)
    const s = Math.min(0.024, Math.max(0.017, (world * 1.3) / viewH))
    ref.current.scale.set(s * aspect, s, 1)
  })
  return (
    <sprite ref={ref} position={position} scale={[size * aspect, size, 1]} renderOrder={10}>
      <spriteMaterial map={tex} depthTest={false} sizeAttenuation={false} transparent toneMapped={false} />
    </sprite>
  )
}

/** Plain line segments in world space. */
export function Lines({ pts, color, onTop = false }: { pts: THREE.Vector3[]; color: string; onTop?: boolean }) {
  const g = useMemo(() => new THREE.BufferGeometry().setFromPoints(pts), [pts])
  useEffect(() => () => g.dispose(), [g])
  return (
    <lineSegments geometry={g} renderOrder={onTop ? 9 : 0}>
      <lineBasicMaterial color={color} depthTest={!onTop} transparent={onTop} />
    </lineSegments>
  )
}

