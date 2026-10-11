import { Hono } from 'hono'
import type { Auth } from './auth'

/** The playground's HTTP API. TanStack Start forwards `/api/*` here. */
export function createApp(auth: Auth) {
  const app = new Hono().basePath('/api')

  app.get('/health', (c) => c.json({ ok: true, kit: '@niway/admin-kit' }))
  app.on(['GET', 'POST'], '/auth/*', (c) => auth.handler(c.req.raw))

  // A route gated by the typed server flag: 401 signed out, 403 without access.
  app.get('/early-access/demo', async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json({ code: 'UNAUTHORIZED', message: 'Sign in to continue' }, 401)
    if (!(await auth.hasEarlyAccess(session.user.id, 'cloud-beta'))) {
      return c.json({ code: 'EARLY_ACCESS_REQUIRED', message: 'Request access to cloud-beta' }, 403)
    }
    return c.json({ feature: 'cloud-beta', message: 'Welcome to the cloud beta.' })
  })

  return app
}
