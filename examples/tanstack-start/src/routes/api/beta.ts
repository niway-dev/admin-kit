import { createFileRoute } from '@tanstack/react-router'
import { earlyAccessPlugin } from '../../server/auth.server'
import { getAuth } from '../../server/runtime.server'

// The server-side gate. Hiding the UI is a convenience; this is the real
// check, and it reads the database on every call, so an approval or a revoke
// shows up immediately. 401 signed out, 403 without access.
const beta = async ({ request }: { request: Request }) => {
  const auth = await getAuth()
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) {
    return Response.json({ code: 'UNAUTHORIZED', message: 'Sign in to continue' }, { status: 401 })
  }
  if (!(await earlyAccessPlugin.hasEarlyAccess(session.user.id, 'cloud-beta'))) {
    return Response.json(
      { code: 'EARLY_ACCESS_REQUIRED', message: 'Request access to cloud-beta' },
      { status: 403 },
    )
  }
  return Response.json({ feature: 'cloud-beta', message: 'Welcome to the cloud beta.' })
}

export const Route = createFileRoute('/api/beta')({ server: { handlers: { GET: beta } } })
