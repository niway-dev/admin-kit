import { createFileRoute } from '@tanstack/react-router'
import { getAuth } from '../../../server/runtime.server'

// Everything under /api/auth is Better Auth (and, once installed, the kit's endpoints).
const forward = async ({ request }: { request: Request }) => (await getAuth()).handler(request)

export const Route = createFileRoute('/api/auth/$')({
  server: { handlers: { GET: forward, POST: forward } },
})
