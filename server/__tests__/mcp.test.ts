import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { exampleDesign, newBox, opening } from '../../src/lib/defaults'
import { decodeDesign, designLink, encodeDesign } from '../../src/lib/share'
import type { Design } from '../../src/lib/types'
import { handle } from '../http'
import { createMcpServer } from '../mcp'

const ORIGIN = 'https://sheetmetal.example'

async function client() {
  const [a, b] = InMemoryTransport.createLinkedPair()
  await createMcpServer({ origin: ORIGIN }).connect(a)
  const c = new Client({ name: 'test', version: '1' })
  await c.connect(b)
  return c
}

/** A slot box: a 60 x 1 slot cut on site, its collar made loose with a flange, and spacers. */
function slotBox(): Design {
  const d = exampleDesign()
  const b = { ...newBox(60, 10, 10), id: 'b1', name: 'Box', pos: [0, 5, 0] as [number, number, number] }
  b.openings = [opening({ face: 'front', u: 0, v: 0, profile: { shape: 'rect', w: 60, h: 1 }, collar: 7, spacers: 4, spacerWidth: 7, field: true, fieldCollar: 'shop', fieldFlange: 1.5 })]
  return { ...d, name: 'Slot box', pieces: [b] }
}

type Text = { type: 'text'; text: string }
type Image = { type: 'image'; data: string; mimeType: string }

describe('design links', () => {
  it('round-trip a design', () => {
    const d = slotBox()
    expect(decodeDesign(designLink(ORIGIN, d))).toEqual(d)
    expect(decodeDesign(encodeDesign(d))).toEqual(d)
  })
  it('say what is wrong with a bad one', () => {
    expect(() => decodeDesign('#d=abc')).toThrow(/cut off or damaged/)
  })
})

describe('MCP tools', () => {
  it('lists its tools', async () => {
    const c = await client()
    const names = (await c.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['design_guide', 'read_design', 'view_design', 'export_package', 'make_design_link']))
  })

  it('reads a design from its link: cut list and sheet text', async () => {
    const c = await client()
    const r = await c.callTool({ name: 'read_design', arguments: { design_link: designLink(ORIGIN, slotBox()) } })
    const out = JSON.parse((r.content as Text[])[0].text)
    expect(out.cut_list).toEqual([
      { mark: 1, piece: 'Box', size: '60 W x 10 H x 10 D', gauge: 26, qty: 1 },
      { mark: 2, piece: 'Collar', size: '60 x 1 x 7" long', gauge: 26, qty: 1 },
    ])
    expect(out.shop_sheet_text).toMatch(/1-1\/2" flange all around/)
    expect(out.field_sheet_text).toMatch(/Cut 60 x 1 · front/)
    expect(out.links.package_zip).toMatch(/^https:\/\/sheetmetal\.example\/api\/package\?d=/)
  })

  it('shows the drawings as PNG images', async () => {
    const c = await client()
    const r = await c.callTool({ name: 'view_design', arguments: { design: slotBox() as unknown as Record<string, unknown> } })
    const imgs = (r.content as (Text | Image)[]).filter((x): x is Image => x.type === 'image')
    expect(imgs).toHaveLength(2) // one isometric per piece
    const png = Buffer.from(imgs[0].data, 'base64')
    expect(png.subarray(1, 4).toString()).toBe('PNG')
  })

  it('checks a written design and says what is wrong', async () => {
    const c = await client()
    const bad = await c.callTool({ name: 'make_design_link', arguments: { design: { version: 1, pieces: [{ id: 'a', parentId: 'nope' }] } } })
    expect(bad.isError).toBe(true)
    expect((bad.content as Text[])[0].text).toMatch(/isn't in the design/)
  })
})

describe('package and sheet routes', () => {
  it('serves the zip with both sheets, drawings, cut list and the design', async () => {
    const r = await handle(new Request(`${ORIGIN}/api/package?d=${encodeDesign(slotBox())}&lang=es`))
    expect(r.headers.get('content-type')).toBe('application/zip')
    const files = Object.keys(unzipSync(new Uint8Array(await r.arrayBuffer())))
    expect(files).toEqual(expect.arrayContaining(['shop-sheet.html', 'field-sheet.html', 'cut-list.csv', 'README.txt', 'Slot-box.sheetmetal.json']))
    expect(files.some((f) => /^drawings\/shop\/piece-2-.*\.png$/.test(f))).toBe(true)
  })

  it('serves a sheet as a page', async () => {
    const r = await handle(new Request(`${ORIGIN}/api/sheet?kind=shop&d=${encodeDesign(slotBox())}`))
    const html = await r.text()
    expect(html).toMatch(/^<!DOCTYPE html>/)
    expect(html).toMatch(/Slot box/)
  })
})

describe('the MCP key', () => {
  const list = (url: string) =>
    handle(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) }))

  it('no key: the link tools only', async () => {
    const r = await list(`${ORIGIN}/api/mcp`)
    const names = (await r.json()).result.tools.map((t: { name: string }) => t.name)
    expect(names).not.toContain('list_designs')
  })

  it('a wrong key is refused', async () => {
    const r = await list(`${ORIGIN}/api/mcp?key=wrong`)
    expect(r.status).toBe(401)
  })
})
