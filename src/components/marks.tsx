import { useEffect, useMemo } from 'react'
import * as THREE from 'three'

/** Text that always faces the camera and keeps its size on screen. */
export function Label({ text, position, bg = '#1f2328', fg = '#ffffff', size = 0.035 }: { text: string; position: THREE.Vector3; bg?: string; fg?: string; size?: number }) {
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
export function Lines({ pts, color, onTop = false }: { pts: THREE.Vector3[]; color: string; onTop?: boolean }) {
  const g = useMemo(() => new THREE.BufferGeometry().setFromPoints(pts), [pts])
  useEffect(() => () => g.dispose(), [g])
  return (
    <lineSegments geometry={g} renderOrder={onTop ? 9 : 0}>
      <lineBasicMaterial color={color} depthTest={!onTop} transparent={onTop} />
    </lineSegments>
  )
}

