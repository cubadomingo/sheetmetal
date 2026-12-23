// On Vercel: lay the build out in Vercel's Build Output format, the app as static files and server/ as one
// function behind /api/mcp, /api/sheet and /api/package. Elsewhere (local builds) it does nothing.
// Run after `vite build`. Docs: https://vercel.com/docs/build-output-api/v3
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { build } from 'vite'

if (!process.env.VERCEL && !process.argv.includes('--force')) process.exit(0)

const out = '.vercel/output'
const fn = `${out}/functions/api.func`
rmSync(out, { recursive: true, force: true })
mkdirSync(`${fn}/assets`, { recursive: true })

cpSync('dist', `${out}/static`, { recursive: true })

await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'server/node.ts',
    outDir: fn,
    emptyOutDir: false,
    target: 'node22',
    minify: false,
    rollupOptions: {
      output: {
        format: 'es',
        entryFileNames: 'index.mjs',
        codeSplitting: false,
        // bundled CommonJS packages still call require() for Node's own modules
        banner: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
      },
    },
  },
})

cpSync('node_modules/@resvg/resvg-wasm/index_bg.wasm', `${fn}/assets/resvg.wasm`)
for (const f of ['NotoSans-Regular.ttf', 'NotoSans-Bold.ttf', 'OFL.txt', 'DejaVuSans.ttf', 'DejaVu-LICENSE.txt']) cpSync(`server/fonts/${f}`, `${fn}/assets/${f}`)

writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60 }, null, 2))
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: 'module' }))
writeFileSync(
  `${out}/config.json`,
  JSON.stringify(
    {
      version: 3,
      routes: [{ src: '^/api/(mcp|sheet|package)/?$', dest: '/api?route=$1' }, { handle: 'filesystem' }],
    },
    null,
    2,
  ),
)
console.log('Vercel output ready: static app + /api (MCP, sheets, package)')
