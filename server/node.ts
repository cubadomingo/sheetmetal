// Node's (req, res) to the Web Request/Response the routes use: for the Vite dev server and Vercel.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { handle } from './http'

export async function nodeHandler(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost'
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? 'http'
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c as Buffer)
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : Buffer.concat(chunks)
  const r = await handle(new Request(`${proto}://${host}${req.url}`, { method: req.method, headers, body }))
  res.statusCode = r.status
  r.headers.forEach((v, k) => res.setHeader(k, v))
  res.end(Buffer.from(await r.arrayBuffer()))
}

export default nodeHandler
