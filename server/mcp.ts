// The MCP tools (Claude, ChatGPT, any MCP client). Stateless: a design comes in as a link from the app
// ("Copy link for Claude"), its code, or the design JSON itself; links going out carry the design too.
// Nothing is stored. Same drawing code as the app, so what a tool shows is what the app prints.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { place } from '../src/lib/assembly'
import { exampleDesign } from '../src/lib/defaults'
import { checkDesign, decodeDesign, designLink, encodeDesign } from '../src/lib/share'
import type { Design } from '../src/lib/types'
import { getDesign as savedDesign, listDesigns, listProjects, saveDesign } from './db'
import { cutList } from './package'
import { svgToPng } from './png'
import { drawings, sheetText, type SheetKind } from './render'

const INSTRUCTIONS = `Sheet Metal Designer: custom HVAC sheet metal pieces (plenums, boxes, slot diffuser boxes, transitions, boots), drawn in 3D, with a shop sheet for the fabricator and a field sheet for the installers.
A design comes as a link from the app (Designs > "Copy link for Claude", it has #d= in it), or as design JSON. Pass the link as design_link exactly as given.
read_design: the cut list, sizes, gauges, field cuts and every note on the shop sheet, as text.
view_design: look at the drawings (PNG). Default: one isometric per piece; all=true for every drawing on the sheet.
export_package: links to a zip with both sheets (HTML, print to PDF), every drawing (SVG + PNG), the cut list (CSV) and the design file; also the sheets on their own and a link that opens the design in the app.
To make or change a design: call design_guide for the format, write the JSON, then make_design_link to check it and get a link the user can open. Show the user that link.
Sizes are inches, inside (air side). Sheets can be English (en) or Spanish (es).`

const designArgs = {
  design_id: z.string().max(64).optional().describe('A saved design\'s id (from list_designs), when this connector has saved designs'),
  design_link: z.string().max(60000).optional().describe('A Sheet Metal Designer link (with #d=…) or just its code'),
  design: z.record(z.string(), z.unknown()).optional().describe('The design JSON (see design_guide); instead of design_link'),
}
const lang = z.enum(['en', 'es']).optional().describe('Sheet language: en (default) or es')

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] })
const fail = (message: string) => ({ content: [{ type: 'text' as const, text: message }], isError: true })

/** The design from a tool's arguments, checked; throws a plain-words error. */
async function getDesign(a: { design_id?: string; design_link?: string; design?: Record<string, unknown> }, saved: boolean): Promise<Design> {
  if (a.design_id) {
    if (!saved) throw new Error('This connector has no saved designs: give design_link (from the app: Designs > Copy link for Claude).')
    return savedDesign(a.design_id)
  }
  if (a.design_link) return decodeDesign(a.design_link)
  if (a.design) return checkDesign(a.design)
  throw new Error('Give design_link (from the app: Designs > Copy link for Claude) or design (the JSON).')
}

/** Builds the 3D model once: catches a design the app couldn't draw. */
function drawable(d: Design) {
  try {
    place(d)
  } catch (e) {
    throw new Error(`The design doesn't draw: ${(e as Error).message}. Check it against design_guide.`)
  }
  return d
}

const sheetLinks = (origin: string, d: Design, l: string) => {
  const q = `d=${encodeDesign(d)}&lang=${l}`
  return {
    open_in_app: designLink(origin, d),
    package_zip: `${origin}/api/package?${q}`,
    shop_sheet: `${origin}/api/sheet?kind=shop&${q}`,
    field_sheet: `${origin}/api/sheet?kind=field&${q}`,
  }
}

const GUIDE = `Design JSON (version 1). Inches. A box's own axes: width X (left to right), height Y (up), depth Z (front is +Z).
{ "version": 1, "id": "any-id", "name": "Supply plenum", "job": "", "updatedAt": "<ISO time>", "pieces": [ <piece>, ... ] }

Box (most work is boxes):
{ "kind": "box", "id": "b1", "name": "Box", "w": 60, "h": 10, "l": 10,
  "openings": [ <opening>, ... ],
  "parentId": null, "parentPort": "out", "roll": 0, "orient": "forward",
  "pos": [0, 5, 0],          // center of the box; y = h/2 sits it on the floor
  "gauge": null,             // null = the default for its size (26 ga up to 30" panels)
  "qty": 1, "notes": "" }

Opening on a box face:
{ "id": "o1", "face": "front" | "back" | "left" | "right" | "top" | "bottom",
  "u": 0, "v": 0,            // center offset from the face center: u = to the right, v = up, as you look at that face from outside
                             // (top: v is toward the back; bottom: v is toward the front)
  "profile": { "shape": "rect", "w": 60, "h": 1 } | { "shape": "round", "d": 8 },
  "collar": 2,               // collar sticking out, inches (0 = just a hole)
  "spacers": 4, "spacerWidth": 1,   // optional: plates across a long rect opening (in its collar if it has one)
  "field": true,             // optional: cut on site; the shop builds the box without it
  "fieldCollar": "shop" | "stock" | "flange",  // with field: shop makes the collar loose (two pieces) / stock takeoff / installers bend it out of the box
  "fieldFlange": 1           // with fieldCollar "shop": the flange around the loose collar that screws to the box
}
A whole open face: { "id": "o2", "face": "bottom", "u": 0, "v": 0, "profile": { "shape": "rect", "w": 1, "h": 1 }, "collar": 0, "full": true }

Two boxes as one piece (an L, a box on a box): the second box has "parentId": "<first box id>", "parentPort": "<id of a full opening on the first box where it joins>", and its own openings[0] is { "full": true, "face": "bottom", ... } (its joining face). Easier: draw two touching boxes and merge them in the app.
Other kinds: "straight" (profile, length), "transition" (from, to, length, offsetX, offsetY), "elbow" (profile, angle, radius, turn: up|down|left|right, gores), "cap" (profile); they join outlet-to-inlet with parentId and parentPort "out".

After writing a design, call make_design_link: it checks it, reads back where every hole sits from the edges, and gives a link to open it. Then view_design to see it.
Example (an 84 x 24 x 36 supply plenum with four openings):
`

const SAVED = `
This connector also has the team's saved designs (what the app saves online): list_designs and list_projects find them, design_id opens one in every tool, save_design writes one back (it shows up in the app). Before saving over a design, read it first and tell the user what changes.`

/** saved: the request carried the MCP key and the database is set up, so the saved-design tools are on. */
export function createMcpServer({ origin, saved = false }: { origin: string; saved?: boolean }) {
  const server = new McpServer({ name: 'sheet-metal-designer', version: '1.0.0' }, { instructions: INSTRUCTIONS + (saved ? SAVED : '') })

  server.registerTool(
    'design_guide',
    { title: 'Design format', description: 'How a design is written (JSON), with an example. Read before writing or changing a design.', inputSchema: {}, annotations: { readOnlyHint: true } },
    async () => ({ content: [{ type: 'text', text: GUIDE + JSON.stringify(exampleDesign(), null, 2) }] }),
  )

  server.registerTool(
    'read_design',
    {
      title: 'Read a design',
      description: 'The design as the shop sheet and field sheet say it: cut list (mark, piece, size, gauge, qty), every piece\'s sizes and openings (located from the edges), field cuts and notes. Plain text plus the cut list as data.',
      inputSchema: { ...designArgs, lang },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const d = drawable(await getDesign(a, saved))
        const l = a.lang ?? 'en'
        return json({
          name: d.name,
          job: d.job,
          cut_list: cutList(d, l),
          shop_sheet_text: sheetText(d, 'shop', { lang: l }),
          field_sheet_text: sheetText(d, 'field', { lang: l }),
          links: sheetLinks(origin, d, l),
        })
      } catch (e) {
        return fail((e as Error).message)
      }
    },
  )

  server.registerTool(
    'view_design',
    {
      title: 'Look at the drawings',
      description: 'The shop (or field) sheet\'s drawings as PNG images: by default one isometric (3D line drawing with sizes) per piece; all=true for every drawing (face views, hole locations, spacers, flanges). piece=N for one piece only.',
      inputSchema: {
        ...designArgs,
        lang,
        sheet: z.enum(['shop', 'field']).optional().describe('shop (default) or field'),
        all: z.boolean().optional().describe('Every drawing, not just the isometrics'),
        piece: z.number().int().min(1).optional().describe('Only this piece mark'),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const d = drawable(await getDesign(a, saved))
        const kind: SheetKind = a.sheet ?? 'shop'
        let list = drawings(d, kind, { lang: a.lang ?? 'en' }).filter((x) => x.mark > 0 && (!a.piece || x.mark === a.piece))
        if (!a.all) list = list.filter((x, i, all) => all.findIndex((y) => y.mark === x.mark) === i)
        if (!list.length) return fail(a.piece ? `There's no piece ${a.piece} on the ${kind} sheet.` : `The ${kind} sheet has no drawings (no pieces, or nothing cut in the field).`)
        const MAX = 16
        const shown = list.slice(0, MAX)
        const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = []
        for (const x of shown) {
          content.push({ type: 'text', text: `Piece ${x.mark}: ${x.caption}` })
          content.push({ type: 'image', data: Buffer.from(await svgToPng(x.svg)).toString('base64'), mimeType: 'image/png' })
        }
        if (list.length > MAX) content.push({ type: 'text', text: `${list.length - MAX} more drawings not shown: ask for one piece at a time (piece=N), or use export_package.` })
        return { content }
      } catch (e) {
        return fail((e as Error).message)
      }
    },
  )

  server.registerTool(
    'export_package',
    {
      title: 'Download the package',
      description: 'Links for the user: a zip with both sheets (HTML: open and print or save as PDF), every drawing (SVG + PNG), the cut list (CSV) and the design file; the shop and field sheets on their own; and a link that opens the design in the app. The links carry the design: anyone with one can open it.',
      inputSchema: { ...designArgs, lang },
      annotations: { readOnlyHint: true },
    },
    async (a) => {
      try {
        const d = drawable(await getDesign(a, saved))
        return json({ name: d.name, ...sheetLinks(origin, d, a.lang ?? 'en') })
      } catch (e) {
        return fail((e as Error).message)
      }
    },
  )

  server.registerTool(
    'make_design_link',
    {
      title: 'Check a design and get its link',
      description: 'Checks design JSON you wrote or changed (see design_guide), and returns a link that opens it in the app (it saves there when opened), plus the shop sheet as text so you can confirm sizes and hole locations.',
      inputSchema: { design: z.record(z.string(), z.unknown()).describe('The design JSON'), lang },
    },
    async (a) => {
      try {
        const d = drawable(checkDesign({ updatedAt: new Date().toISOString(), ...a.design }))
        const l = a.lang ?? 'en'
        return json({ ...sheetLinks(origin, d, l), cut_list: cutList(d, l), shop_sheet_text: sheetText(d, 'shop', { lang: l }) })
      } catch (e) {
        return fail((e as Error).message)
      }
    },
  )

  if (saved) {
    server.registerTool(
      'list_designs',
      {
        title: 'Find saved designs',
        description: 'The team\'s saved designs, newest first: id, name, job, project, how many pieces, when it last changed. query matches the name or job; project_id limits it to one project.',
        inputSchema: { query: z.string().max(100).optional(), project_id: z.string().max(64).optional(), limit: z.number().int().min(1).max(200).optional() },
        annotations: { readOnlyHint: true },
      },
      async (a) => {
        try {
          return json(await listDesigns({ query: a.query, projectId: a.project_id, limit: a.limit }))
        } catch (e) {
          return fail((e as Error).message)
        }
      },
    )

    server.registerTool(
      'list_projects',
      { title: 'Saved projects', description: 'Projects (jobs) with their address, notes and how many designs each has.', inputSchema: {}, annotations: { readOnlyHint: true } },
      async () => {
        try {
          return json(await listProjects())
        } catch (e) {
          return fail((e as Error).message)
        }
      },
    )

    server.registerTool(
      'save_design',
      {
        title: 'Save a design',
        description: 'Saves design JSON to the team\'s saved designs: a new id makes a new design, an existing id saves over that design (the app shows the change). Check it with make_design_link first. Returns the link that opens it.',
        inputSchema: { design: z.record(z.string(), z.unknown()).describe('The design JSON (see design_guide)'), lang },
        annotations: { destructiveHint: true },
      },
      async (a) => {
        try {
          const d = await saveDesign(drawable(checkDesign(a.design)))
          return json({ saved: { id: d.id, name: d.name, updatedAt: d.updatedAt }, ...sheetLinks(origin, d, a.lang ?? 'en') })
        } catch (e) {
          return fail((e as Error).message)
        }
      },
    )
  }

  return server
}
