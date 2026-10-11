import { scaffold } from '@niway/admin-kit'
import { Hono } from 'hono'
import type { Auth } from './auth'

/** The playground's HTTP API. TanStack Start forwards `/api/*` here. */
export function createApp(auth: Auth) {
  const app = new Hono().basePath('/api')

  app.get('/health', (c) => c.json({ ok: true, kit: scaffold.package }))
  app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw))

  return app
}
