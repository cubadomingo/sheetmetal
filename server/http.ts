// The server's routes, as plain Web Request -> Response (the same in the Vite dev server and on Vercel):
//   /api/mcp       the MCP endpoint (Streamable HTTP, stateless)
//   /api/sheet     ?kind=shop|field&d=<code>&lang=en|es   a sheet as a page (print or save as PDF)
//   /api/package   ?d=<code>&lang=en|es                    the zip
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { decodeDesign, designLink } from '../src/lib/share'
import { dbEnabled } from './db'
import { createMcpServer } from './mcp'
import { designPackage } from './package'
import { sheetHtml } from './render'

const MAX_BYTES = 512 * 1024

/**
 * The MCP key (SHEETMETAL_MCP_KEY) turns on the saved-design tools. Clients send it as
 * `Authorization: Bearer <key>` or in the URL as `?key=<key>` (claude.ai connectors only take a URL).
 * No key: the link-only tools. A wrong key: refused.
 */
function keyCheck(req: Request): 'none' | 'ok' | 'bad' {
  const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  const supplied = bearer ?? new URL(req.url).searchParams.get('key')
  if (!supplied) return 'none'
  const key = process.env.SHEETMETAL_MCP_KEY
  if (!key || supplied.length !== key.length) return 'bad'
  let diff = 0
  for (let i = 0; i < key.length; i++) diff |= supplied.charCodeAt(i) ^ key.charCodeAt(i)
  return diff === 0 ? 'ok' : 'bad'
}

/** Public origin for links the tools return, honoring a reverse proxy's forwarded host. */
function publicOrigin(req: Request): string {
  const url = new URL(req.url)
  const host = req.headers.get('x-forwarded-host')?.split(',')[0].trim()
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0].trim()
  return host ? `${proto === 'http' ? 'http' : 'https'}://${host}` : url.origin
}

const page = (status: number, msg: string) =>
  new Response(`<!DOCTYPE html><meta charset="utf-8"><title>Sheet Metal Designer</title><p style="font:16px system-ui;margin:40px">${msg.replace(/</g, '&lt;')}</p>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })

export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url)
  // on Vercel every /api/* path comes to one function as ?route=…
  const route = url.searchParams.get('route') ?? url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '')
  const lang = url.searchParams.get('lang') === 'es' ? 'es' : 'en'
  try {
    if (route === 'mcp') {
      if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return Response.json({ error: 'Body is too large.' }, { status: 413 })
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
      const key = keyCheck(req)
      if (key === 'bad') return Response.json({ error: 'Invalid MCP key.' }, { status: 401 })
      const server = createMcpServer({ origin: publicOrigin(req), saved: key === 'ok' && dbEnabled() })
      await server.connect(transport)
      return transport.handleRequest(req)
    }
    if (route === 'sheet' || route === 'package') {
      const code = url.searchParams.get('d')
      if (!code) return page(400, 'This link has no design in it.')
      const design = decodeDesign(code)
      if (route === 'sheet') {
        const kind = url.searchParams.get('kind') === 'field' ? 'field' : 'shop'
        return new Response(sheetHtml(design, kind, { lang }), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' } })
      }
      const { name, zip } = await designPackage(design, { lang, link: designLink(publicOrigin(req), design) })
      return new Response(zip as BodyInit, {
        headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'public, max-age=31536000, immutable' },
      })
    }
    return page(404, 'Not found.')
  } catch (e) {
    return page(400, (e as Error).message)
  }
}
