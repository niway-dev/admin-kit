/**
 * Serves the production build (`bun run build` first) on the port in
 * BETTER_AUTH_URL, 3100 by default. TanStack Start builds a fetch handler, not
 * a server, so this file adds the listener and the static assets.
 */
import { extname, join, normalize } from 'node:path'

process.env.NODE_ENV ??= 'production'

// Fail at startup, not on the first request, when the secret is missing.
if (process.env.NODE_ENV === 'production' && !process.env.BETTER_AUTH_SECRET) {
  console.error('BETTER_AUTH_SECRET is required when NODE_ENV=production (see .env.example)')
  process.exit(1)
}

const root = join(process.cwd(), 'dist', 'client')
const { default: server } = await import(join(process.cwd(), 'dist', 'server', 'server.js'))
const port = Number(new URL(process.env.BETTER_AUTH_URL ?? 'http://localhost:3100').port || 3100)

Bun.serve({
  port,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    // Built assets are fingerprinted, so they can be cached forever.
    if (extname(pathname) && !pathname.includes('..')) {
      const file = Bun.file(join(root, normalize(pathname)))
      if (await file.exists()) {
        return new Response(file, {
          headers: { 'cache-control': 'public, max-age=31536000, immutable' },
        })
      }
    }
    return server.fetch(request)
  },
})
console.info(`listening on http://localhost:${port}`)
