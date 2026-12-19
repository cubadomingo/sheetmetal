# Sheet Metal Designer

Standalone 3D sheet metal design app (Vite, React 19, three.js via @react-three/fiber + drei, TypeScript). pnpm via `corepack pnpm`. Dev server on port 3004, bound to 0.0.0.0.

## Treat it as open source (MIT-0)

- Everything committed is public. No secrets, customer names, addresses, job files or internal business details in code, comments, docs or commits. Examples use made-up designs.
- No business name or logo hard-coded: the company line on the shop sheet is a user setting.
- The app stores nothing on a server: browser localStorage or a file the user saves.

## Conventions

- Inches everywhere. A piece's inlet is at its local origin with air moving along +Z, +Y up; outlets are port frames (`geometry.ts`). Children attach inlet-to-outlet.
- Geometry changes get a focused test in `src/lib/__tests__/`.

## Before committing

`corepack pnpm test`, `corepack pnpm lint` (0 warnings), `corepack pnpm build`.
