import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The MCP endpoint, sheets and zip (server/) under /api in dev too, so Claude can use a local copy.
const api: Plugin = {
  name: 'sheetmetal-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith('/api/')) return next()
      try {
        const m = await server.ssrLoadModule('/server/node.ts')
        await m.nodeHandler(req, res)
      } catch (e) {
        next(e)
      }
    })
  },
}

export default defineConfig({
  plugins: [react(), api],
  server: { host: '0.0.0.0', port: 3004 },
  preview: { host: '0.0.0.0', port: 3004 },
  build: { chunkSizeWarningLimit: 1500 },
})
