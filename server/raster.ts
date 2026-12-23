// The field sheet's 3D picture on the server: the app takes it from its WebGL view, which a server doesn't
// have. Here the same model is painted pixel by pixel with a depth buffer (so faces never cover each other in
// the wrong order), the outline goes on top, and it's drawn at 3x and scaled down for smooth edges.
import { deflateSync } from 'node:zlib'
import type { IsoRender } from '../src/lib/drawing'

const SS = 3
const LINE = [58, 63, 69]

/** The picture as a PNG data URL, about `width` px wide (and at most `maxH` tall). */
export function renderPng(r: IsoRender, width = 1500, maxH = 760): string {
  const pad = 24
  const sw = Math.max(1e-3, r.maxX - r.minX)
  const sh = Math.max(1e-3, r.maxY - r.minY)
  const scale = Math.min((width - pad * 2) / sw, (maxH - pad * 2) / sh)
  const W = Math.ceil(sw * scale + pad * 2)
  const H = Math.ceil(sh * scale + pad * 2)
  const BW = W * SS
  const BH = H * SS
  const px = (x: number) => (pad + (x - r.minX) * scale) * SS
  const py = (y: number) => (pad + (r.maxY - y) * scale) * SS

  const rgb = new Uint8Array(BW * BH * 3).fill(255)
  const depth = new Float32Array(BW * BH).fill(-Infinity)

  for (const t of r.tris) {
    const [a, b, c] = t.pts.map(([x, y, z]) => [px(x), py(y), z])
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])))
    const maxX = Math.min(BW - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])))
    const maxY = Math.min(BH - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (Math.abs(area) < 1e-9) continue
    for (let y = minY; y <= maxY; y++) {
      const fy = y + 0.5
      for (let x = minX; x <= maxX; x++) {
        const fx = x + 0.5
        const w0 = ((b[0] - fx) * (c[1] - fy) - (b[1] - fy) * (c[0] - fx)) / area
        const w1 = ((c[0] - fx) * (a[1] - fy) - (c[1] - fy) * (a[0] - fx)) / area
        const w2 = 1 - w0 - w1
        // a hair of slack so neighbouring triangles leave no seam
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2]
        const i = y * BW + x
        if (z <= depth[i]) continue
        depth[i] = z
        rgb[i * 3] = t.rgb[0]
        rgb[i * 3 + 1] = t.rgb[1]
        rgb[i * 3 + 2] = t.rgb[2]
      }
    }
  }

  // outline: already only the visible stretches, so no depth test
  const rad = 0.55 * SS
  for (const [x1, y1, x2, y2] of r.segs) {
    const ax = px(x1)
    const ay = py(y1)
    const bx = px(x2)
    const by = py(y2)
    const len = Math.hypot(bx - ax, by - ay)
    const n = Math.max(1, Math.ceil(len / 0.5))
    for (let k = 0; k <= n; k++) {
      const cx = ax + ((bx - ax) * k) / n
      const cy = ay + ((by - ay) * k) / n
      for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++)
        for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
          if (x < 0 || y < 0 || x >= BW || y >= BH) continue
          if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > rad * rad) continue
          const i = (y * BW + x) * 3
          rgb[i] = LINE[0]
          rgb[i + 1] = LINE[1]
          rgb[i + 2] = LINE[2]
        }
    }
  }

  // scale down SS x SS: smooth edges
  const out = Buffer.alloc((W * 3 + 1) * H)
  for (let y = 0; y < H; y++) {
    out[y * (W * 3 + 1)] = 0
    for (let x = 0; x < W; x++)
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0
        for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) sum += rgb[((y * SS + dy) * BW + x * SS + dx) * 3 + ch]
        out[y * (W * 3 + 1) + 1 + x * 3 + ch] = Math.round(sum / (SS * SS))
      }
  }
  return `data:image/png;base64,${png(W, H, out).toString('base64')}`
}

// ---------- a minimal PNG writer (8-bit RGB) ----------

const CRC = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function png(w: number, h: number, raw: Buffer): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
