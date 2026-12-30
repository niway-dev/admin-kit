// How an operator command reaches the host: the kit's HTTP client, with the
// bearer token added and every failure turned into an `ApiError`.

import { createHttpClient, type ApiResult, type HttpClient } from '@admin-kit/core/client'
import type { Io } from '../types'
import { UsageError } from './output'

export const DEFAULT_BASE_PATH = '/api/auth'
export const TIMEOUT_MS = 15_000

export type ConnectionFlags = { url?: string; 'base-path'?: string; token?: string }

const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/

/**
 * The client of one command. Throws `UsageError` for a missing or unusable
 * setting. With `warn`, a token about to travel in clear text is reported.
 */
export function connect(flags: ConnectionFlags, io: Io, { warn = false } = {}): HttpClient {
  const url = flags.url || io.env.ADMIN_KIT_URL
  if (!url) throw new UsageError('pass --url <origin> or set ADMIN_KIT_URL')
  const origin = url.replace(/\/+$/, '')
  // The value is not echoed: a URL may carry a password.
  const parsed = URL.canParse(origin) ? new URL(origin) : null
  if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) {
    throw new UsageError('the URL must be http(s), without a user or password')
  }
  // Checked on the text: a bare `?` or `#` leaves `search` and `hash` empty, and
  // would still swallow the route path.
  if (/[?#]/.test(origin)) {
    throw new UsageError('the URL takes no query string or fragment')
  }

  const path = flags['base-path'] ?? (io.env.ADMIN_KIT_BASE_PATH || DEFAULT_BASE_PATH)
  const trimmed = path.replace(/^\/+|\/+$/g, '')
  const basePath = trimmed ? `/${trimmed}` : ''

  const token = (flags.token || io.env.ADMIN_KIT_TOKEN || '').trim()
  // A header cannot carry these, and the runtime's error would quote the value.
  if (token && !/^[\x21-\x7e]+$/.test(token)) {
    throw new UsageError('the token has spaces or characters an HTTP header cannot carry')
  }

  // Not refused: a private network such as Tailscale encrypts below HTTP.
  if (warn && token && parsed.protocol === 'http:' && !LOOPBACK.test(parsed.hostname)) {
    io.writeError('admin-kit: warning: the token is sent unencrypted over http')
  }

  let status = 0
  const http = createHttpClient({
    baseURL: origin,
    basePath,
    async fetch(input, init) {
      const response = await io.apiFetch(input, {
        ...init,
        // A redirect is a sign-in page or a wrong path, never the API.
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          ...(init?.headers as Record<string, string> | undefined),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      })
      status = response.status
      return response
    },
  })

  const failure = (code: string, message: string, httpStatus = 0) => ({
    data: null,
    error: { code, message, status: httpStatus },
  })

  /** Requests run one at a time, so `status` belongs to the call that just ended. */
  async function guard<T>(
    method: 'GET' | 'POST',
    call: () => Promise<ApiResult<T>>,
  ): Promise<ApiResult<T>> {
    let result: ApiResult<T>
    try {
      result = await call()
    } catch (error) {
      const { name, message, cause } = error as Error & {
        cause?: { code?: string; message?: string }
      }
      if (name === 'TimeoutError') {
        const applied =
          method === 'POST' ? ' The change may have been applied: list before retrying.' : ''
        return failure('TIMEOUT', `no answer from ${origin} in ${TIMEOUT_MS / 1000}s.${applied}`)
      }
      return failure(
        'NETWORK_ERROR',
        `cannot reach ${origin}: ${cause?.code || cause?.message || message}`,
      )
    }
    if (status >= 300 && status < 400) {
      return failure(
        'REDIRECT',
        'the server answered with a redirect; check --url and --base-path',
        status,
      )
    }
    // Every route answers a JSON object: anything else is another server or page.
    if (!result.error && (result.data === null || typeof result.data !== 'object')) {
      return failure(
        'INVALID_RESPONSE',
        "the answer is not the kit's JSON; check --url and --base-path",
        status,
      )
    }
    return result
  }

  return {
    get: (route, query) => guard('GET', () => http.get(route, query)),
    post: (route, body, headers) => guard('POST', () => http.post(route, body, headers)),
  }
}
