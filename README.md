# Sheet Metal Designer

A small 3D app for designing individual pieces of HVAC sheet metal: custom plenums and boxes, slot diffuser plenums, transitions (square to round, reducers, offsets), boots, elbows, duct and end caps. Size a piece, stretch it, cut openings where you want them, show the client a clean 3D picture, and print a shop sheet for the fabricator.

Open source under [MIT-0](LICENSE). It runs entirely in the browser; nothing is sent to a server.

## What it does

- **Draw it yourself, like SketchUp.** A tool bar down the left: **Rectangle** (R) and **Pen** (L) draw a flat outline on the floor, then you move up (or type the height) and it pulls into a box. **Push/Pull** (P) moves any face in or out. A rectangle drawn on a box face and pulled out is a box merged on (one piece for the shop); pushed down through the top it cuts a notch. **Rect hole** (H) and **Round hole** (C) draw openings right on a face. **Move** (M) slides a piece on the floor, catching flush on other boxes (↑ moves it up and down, to stack boxes); **Merge** (G) makes two boxes that touch one piece. While you draw, type sizes (`48,36`, `12`, `2'6`) and Enter for exact numbers. **Top** looks straight down for drawing flat; **3D** goes back.
- **Design one piece at a time.** Draw it, or type exact sizes in the panel on the right.
- **Custom shapes.** Edit shape shows the box from the top as dots on its corners: drag a corner, or click the + on a side to add a corner there and drag it in or out. That makes L's, notches, angled and cut corners; you can also type where a corner goes. The shop sheet gets the outline from the top with every side's length (angled sides also say how far they cut each way).
- **Open or closed faces.** Click any face and set it open or closed (with an optional collar, and a flange turned in as a lip or out past the box); open faces show open in 3D and are marked OPEN on the shop drawings.
- **Spacers.** Type how many spacers go in a long opening and they space themselves evenly: flat plates set on edge inside, so thin metal doesn't bow.
- **See the inside.** The inside (air side) of the metal is teal, the outside grey; See-through shows into closed boxes.
- **Openings where you click.** Pick round, rect or a whole open face, click a face of the box, then drag the opening around. Its center from the face edges shows as you go, the way the shop lays it out.
- **Optional joining.** Click an opening and hang a transition, boot, duct or elbow on it. A round piece on a rectangular opening gets a smooth square-to-round between them automatically.
- **Real shop geometry.** Square to round is the shop construction (four flat triangles and four corner cones). Round elbows are gored with half end pieces and miter joints through the bend axis.
- **Client view** hides the grid and labels every opening with its size. **Export image** saves a PNG.
- **Shop sheet (takeoff):** a render of the design, a cut list (mark, piece, size, gauge, quantity, notes) and, for every piece, its own page: a dimensioned isometric (hidden lines taken out), every spacer located, dimensioned face views, and every size the shop needs. Print it or save it as a PDF.
- **English or Spanish.** The whole shop sheet switches language with one click.
- Sizes are inches. Type `12 1/2`, `12-1/2`, `12.5` or `2'6`; drawings read in fractions to 1/16".
- Gauges start from a size-based default and can be set per piece.
- **Two PDFs:** **Shop sheet** (what the fabricator builds: cut list, gauges, a drawing card per piece) and **Field sheet** (what the installers do on site: what comes from the shop and where each field cut goes). Each prints or saves as its own PDF.
- **Cut in the field:** check it on a hole (or on a box set into one). The picture still shows it installed, but the shop builds the box plain (its cut list says don't cut there). What goes in the hole: a box that sat in it ships loose as its own piece; a collar is made by the shop (ships loose), a stock takeoff, or bent by the installers out of the box's own metal (the field sheet gives the smaller cut and the bend).
- **Projects:** a page per job (name, address, notes) holding any number of designs: open, add, duplicate, take out or delete them there. The Projects button in the top bar lists every project and the designs not in one. A design in a project prints the project's name and address on its shop sheet.
- Designs save in the browser and to/from a `.sheetmetal.json` file. Optional online saving: build with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (Supabase, Google sign-in; table in `supabase/sheetmetal_designs.sql`) and a **Sign in** button appears; signed in, designs autosave online and show up on any device. Without those settings nothing leaves the browser.

## Run it

```sh
corepack pnpm install
corepack pnpm dev      # http://localhost:3004
corepack pnpm test
corepack pnpm lint
corepack pnpm build
```

## Use it from Claude (MCP)

The app serves an MCP endpoint at `/api/mcp` (Streamable HTTP, no key, nothing stored). Add it as a custom
connector in Claude (Settings > Connectors) or any MCP client, with your deployment's address:
`https://<your-deployment>/api/mcp`. Locally, `corepack pnpm dev` serves it at `http://localhost:3004/api/mcp`
(Claude Code: `claude mcp add --transport http sheetmetal http://localhost:3004/api/mcp`).

A design reaches the tools as a link: in the app, Designs > **Copy link for Claude**. The whole design rides
in the link (after `#d=`), so nothing is saved on the server. Opening such a link opens the design in the app.

| Tool | What |
| --- | --- |
| `read_design` | Cut list, sizes, gauges, field cuts, every note on the shop and field sheets, as text |
| `view_design` | The drawings as PNG images: one isometric per piece, or every drawing (`all`), or one piece |
| `export_package` | Links: a zip (both sheets as HTML to print or save as PDF, every drawing as SVG + PNG, cut list CSV, the design file), each sheet on its own, and a link that opens the design in the app |
| `design_guide` | The design format, with an example |
| `make_design_link` | Checks a design an AI wrote or changed and returns its link and shop sheet text |

**Saved designs.** If the deployment saves designs online (`cloud.ts`), the MCP can read and save them too:
set `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (server-only) and `SHEETMETAL_MCP_KEY` (any long random string)
on the server, and give the connector the address with the key: `https://<your-deployment>/api/mcp?key=<key>`
(or send `Authorization: Bearer <key>`). That adds `list_designs`, `list_projects` and `save_design`, and every
tool takes `design_id`. Without the key the connector only works from links; a wrong key is refused.

The same routes serve `/api/sheet?kind=shop|field&d=<code>&lang=en|es` and `/api/package?d=<code>&lang=en|es`.
On Vercel, `scripts/vercel-output.mjs` bundles `server/` into one function (Build Output API); the drawings
render to PNG with resvg (WebAssembly) and the fonts in `server/fonts` (Noto Sans, OFL; DejaVu Sans, free license).

## Code

| Path | What |
| --- | --- |
| `src/lib/types.ts` | Pieces, profiles, openings, designs |
| `src/lib/geometry.ts` | Builds each piece's surface and its ports (inlet/outlets) |
| `src/lib/assembly.ts` | Places pieces, joins them, auto transitions, add/remove |
| `src/lib/boxedit.ts` | Stretching boxes, keeping openings on their faces, shop layout of openings |
| `src/lib/defaults.ts` | New pieces, presets, default gauges, text for lists and sheets |
| `src/lib/drawing.ts` | Line drawings for the shop sheet: face views and the isometric (hidden lines removed) |
| `src/lib/tools.ts` | Drawing tool math: outlines to boxes, push/pull, notches, typed sizes |
| `src/components/ToolLayer.tsx` | The drawing tools on the 3D view: clicks, previews, the measurement box |
| `src/lib/outline.ts` | Custom shapes: a box's outline from the top, its walls, fitting the box to it |
| `src/lib/extension.ts` | Collars: a box set into another, described from the piece it comes out of |
| `src/lib/i18n.ts` | Shop sheet words in English and Spanish |
| `src/lib/units.ts` | Fraction formatting and parsing |
| `src/lib/storage.ts` | localStorage and design files |
| `src/lib/fabricate.ts` | What the shop builds vs. how it looks installed (field cuts) |
| `src/components/Projects.tsx` | Projects list and project page (`#/projects`, `#/projects/<id>`) |
| `src/lib/cloud.ts` | Optional online saving (Supabase + Google sign-in), off unless the env vars are set |
| `src/components/` | 3D viewport, inspector, shop sheet, form fields |
| `src/lib/share.ts` | A design packed into a link (`#d=…`) and back |
| `server/` | MCP tools, sheets and drawings rendered without a browser, PNGs, the zip, the `/api` routes |

## Limits

This is a design and communication tool. It does not do flat pattern layouts, seam and connection allowances, or SMACNA construction checks; the shop still lays out and builds to its own standards. Default gauges are a starting point, not a code determination.
