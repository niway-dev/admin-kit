// What the transports that read a Fetch `Request` share (Hono, Convex): the
// status of each `KitError` and how a route's input is read. Internal.

import { KitError, type KitErrorStatus } from '../host'
import type { RouteDefinition } from '../ports'

export const STATUS = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  TOO_MANY_REQUESTS: 429,
} as const satisfies Record<KitErrorStatus, number>

export type Input = { ok: true; value: unknown } | { ok: false; error: KitError }

/** Every add-on input is a small JSON object; a larger body is refused. */
const MAX_BODY_BYTES = 1024 * 1024

/** The body as text, or null once it passes the cap: a chunked body has no Content-Length to trust. */
async function readCapped(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null
  if (!request.body) return ''
  // A runtime whose body is not a stream: read it whole, then apply the cap.
  if (typeof request.body.getReader !== 'function') {
    const text = await request.text()
    return new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES ? null : text
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Reads the route input without throwing: a bad body is reported after the
 * rate limit, captcha and admin check, so it answers 429, 401 or 403 first.
 * A POST must say `application/json`: a cross-site form cannot send that
 * without a CORS preflight, so a cookie-authenticated operator cannot be made
 * to approve or reject from another site.
 */
export async function inputOf(
  request: Request,
  route: { method: 'GET' | 'POST'; inputSource?: 'body' | 'query' },
  query: Record<string, string>,
): Promise<Input> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (route.method === 'POST' && type !== 'application/json') {
    return {
      ok: false,
      error: new KitError(
        'BAD_REQUEST',
        'UNSUPPORTED_MEDIA_TYPE',
        'Send the request body as application/json',
      ),
    }
  }
  const source = route.inputSource ?? (route.method === 'GET' ? 'query' : 'body')
  if (source === 'query') return { ok: true, value: query }
  const text = await readCapped(request)
  if (text === null) {
    return {
      ok: false,
      error: new KitError('BAD_REQUEST', 'BODY_TOO_LARGE', 'The request body is over 1 MB'),
    }
  }
  if (!text.trim()) return { ok: true, value: {} }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return {
      ok: false,
      error: new KitError('BAD_REQUEST', 'INVALID_JSON', 'The request body is not valid JSON'),
    }
  }
}

/**
 * `route` with validation that throws `error`: a bad body still goes through
 * the rate limit, captcha and admin check, then fails where its input would
 * have been validated, before any permission check or handler.
 */
export function rejectingInput<Ctx>(
  route: RouteDefinition<Ctx, any, any>,
  error: KitError,
): RouteDefinition<Ctx, any, any> {
  const validate = () => {
    throw error
  }
  return { ...route, input: { '~standard': { version: 1, vendor: 'admin-kit', validate } } }
}
