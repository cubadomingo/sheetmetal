// A design packed into a link: the whole design rides in the address (after #d=), so nothing is stored
// on a server. The app opens it; the MCP tools read it. Deflate + base64url keeps a typical design short.
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate'
import type { Design } from './types'

const toB64url = (u: Uint8Array) => {
  let s = ''
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const u = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i)
  return u
}

/** The design as a short code for a link. */
export function encodeDesign(d: Design): string {
  return toB64url(deflateSync(strToU8(JSON.stringify(d)), { level: 9 }))
}

/** Is this a design? Throws with what's wrong, in plain words. */
export function checkDesign(x: unknown): Design {
  const d = x as Design
  if (!d || typeof d !== 'object') throw new Error('Not a design: expected an object.')
  if (d.version !== 1) throw new Error('Not a design: version must be 1.')
  if (!Array.isArray(d.pieces)) throw new Error('Not a design: pieces must be a list.')
  const ids = new Set<string>()
  for (const p of d.pieces) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) throw new Error('Every piece needs an id.')
    if (ids.has(p.id)) throw new Error(`Two pieces share the id "${p.id}".`)
    ids.add(p.id)
  }
  for (const p of d.pieces) if (p.parentId && !ids.has(p.parentId)) throw new Error(`Piece "${p.id}" is attached to "${p.parentId}", which isn't in the design.`)
  return {
    ...d,
    id: typeof d.id === 'string' && d.id ? d.id : `d${Date.now().toString(36)}`,
    name: typeof d.name === 'string' && d.name ? d.name : 'Untitled design',
    job: typeof d.job === 'string' ? d.job : '',
    updatedAt: typeof d.updatedAt === 'string' ? d.updatedAt : new Date().toISOString(),
  }
}

/** A code, a link with #d=…, or a link with ?d=… back to the design. */
export function decodeDesign(s: string): Design {
  const m = /[#?&]d=([\w-]+)/.exec(s)
  const code = m ? m[1] : s.trim()
  if (!/^[\w-]+$/.test(code)) throw new Error('That is not a design link.')
  let json: string
  try {
    json = strFromU8(inflateSync(fromB64url(code)))
  } catch {
    throw new Error('That design link is cut off or damaged. Copy it again from the app.')
  }
  return checkDesign(JSON.parse(json))
}

/** The link that opens this design in the app. */
export const designLink = (origin: string, d: Design) => `${origin.replace(/\/$/, '')}/#d=${encodeDesign(d)}`
