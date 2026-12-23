# Sheet Metal Designer

Standalone 3D sheet metal design app (Vite, React 19, three.js via @react-three/fiber + drei, TypeScript). pnpm via `corepack pnpm`. Dev server on port 3004, bound to 0.0.0.0.

## Treat it as open source (MIT-0)

- Everything committed is public. No secrets, customer names, addresses, job files or internal business details in code, comments, docs or commits. Examples use made-up designs.
- No business name or logo hard-coded: the company line on the shop sheet is a user setting.
- The app stores nothing on a server by default: browser localStorage or a file the user saves. Online saving (`src/lib/cloud.ts`) is opt-in by build env (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, optional `VITE_GOOGLE_DOMAIN`); no project URL, key or domain in the code. Schema for other deployers: `supabase/sheetmetal_designs.sql`.
- MCP at `/api/mcp` (`server/`): stateless, designs travel in links (`src/lib/share.ts`), nothing stored; with `SHEETMETAL_MCP_KEY` + `SUPABASE_URL` + `SUPABASE_SECRET_KEY` on the server, a `?key=` connector also reads and saves the saved designs (`server/db.ts`). It renders the same `ShopSheet` component server-side, so sheet changes show up in the tools too.

## Conventions

- Inches everywhere. A piece's inlet is at its local origin with air moving along +Z, +Y up; outlets are port frames (`geometry.ts`). Children attach inlet-to-outlet.
- Geometry changes get a focused test in `src/lib/__tests__/`.

## Before committing

`corepack pnpm test`, `corepack pnpm lint` (0 warnings), `corepack pnpm build`.
