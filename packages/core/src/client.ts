// Framework-agnostic browser client for the kit's HTTP API.

export type ApiError = {
  status: number
  code: string
  message: string
  /** Id of the access policy that denied the request (403 `POLICY_DENIED`). */
  policy?: string
}

/** Every call resolves to `{ data }` or `{ error }`; it never throws on an HTTP error. */
export type ApiResult<T> = { data: T; error: null } | { data: null; error: ApiError }

export type HttpClientOptions = {
  /** Origin of the app, e.g. `https://example.com`. Omit for same-origin calls. */
  baseURL?: string
  /** Where the host mounts the kit's routes. Better Auth's default is `/api/auth`. */
  basePath?: string
  /** Any fetch-compatible function. Defaults to the global `fetch`. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
}

export type HttpClient = {
  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<ApiResult<T>>
  /** `headers` are added to the request, e.g. a captcha token in `x-captcha-response`. */
  post<T>(path: string, body?: unknown, headers?: Record<string, string>): Promise<ApiResult<T>>
}

export function createHttpClient(options: HttpClientOptions = {}): HttpClient {
  const { baseURL = '', basePath = '/api/auth' } = options
  const doFetch = options.fetch ?? ((...args) => fetch(...args))

  async function request<T>(path: string, init: RequestInit): Promise<ApiResult<T>> {
    const response = await doFetch(`${baseURL}${basePath}${path}`, {
      credentials: 'include',
      ...init,
    })
    const text = await response.text()
    let json: unknown = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      // A non-JSON body (a proxy error page) is reported through the status below.
    }
    if (response.ok) return { data: json as T, error: null }
    const body = (json ?? {}) as { code?: string; message?: string; policy?: unknown }
    return {
      data: null,
      error: {
        status: response.status,
        code: body.code ?? 'UNKNOWN',
        message: body.message ?? response.statusText,
        ...(typeof body.policy === 'string' ? { policy: body.policy } : {}),
      },
    }
  }

  return {
    get(path, query = {}) {
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined) params.set(key, String(value))
      }
      const qs = params.size > 0 ? `?${params}` : ''
      return request(`${path}${qs}`, { method: 'GET' })
    },
    post(path, body, headers = {}) {
      const extra = Object.fromEntries(
        Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'content-type'),
      )
      return request(path, {
        method: 'POST',
        headers: { ...extra, 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
    },
  }
}

export type { ActionDescriptor } from './actions'
export type { AdminOperation } from './permissions'
export type { FieldDescriptor } from './fields'
