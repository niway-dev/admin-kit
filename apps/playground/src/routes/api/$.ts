import { createFileRoute } from '@tanstack/react-router'
import { getApp } from '../../server/runtime'

// Everything under /api is handled by the Hono app (health + Better Auth).
const forward = async ({ request }: { request: Request }) => (await getApp()).fetch(request)

export const Route = createFileRoute('/api/$')({
  server: { handlers: { GET: forward, POST: forward } },
})
