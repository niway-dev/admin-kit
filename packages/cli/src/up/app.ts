// The request handler of `admin-kit up`: the kit's API on the Hono adapter, the
// prebuilt panel, and the token login that turns the printed URL into a cookie.
// The database is passed in, so nothing here depends on Bun.

import {
  createDrizzleStore,
  defineDrizzleSqliteTables,
  type DrizzleDatabase,
} from '@admin-kit/core/adapters/drizzle'
import { createHonoAdapter, honoHost, type HonoKitCtx } from '@admin-kit/core/adapters/hono'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import {
  buildModels as earlyAccessModels,
  earlyAccessDefinition,
} from '@admin-kit/early-access/definition'
import { buildModels as featuresModels, featuresDefinition } from '@admin-kit/features/definition'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { readFile } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { BASE_PATH, COOKIE_SAFE, isLoopbackHostHeader } from './shared'

export type UpAppOptions = {
  db: DrizzleDatabase
  token: string
  secret: string
  /** The port it listens on. It names the cookie, which a browser does not scope to a port. */
  port: number
  /** Refuse a request whose `Host` is not a loopback name: the guard against DNS rebinding. */
  loopbackOnly: boolean
  /** With none, only the waitlist is mounted: the other add-ons refuse an empty list. */
  features: readonly string[]
  /** Holds `index.html` and `panel.js`. */
  panelDir: string
  /** Holds `admin.css` and `fonts/`. */
  assetsDir: string
}

/** The models of the add-ons `up` mounts for these features. */
export function upModels(features: readonly string[]) {
  return [
    ...waitlistModels({}),
    ...(features.length > 0 ? [...earlyAccessModels({}), ...featuresModels()] : []),
  ]
}

const CONTENT_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
}

const PAGE_HEADERS = {
  'cache-control': 'no-store',
  'content-type': CONTENT_TYPES['.html']!,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
}

const SIGN_IN_PAGE = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8" /><title>Admin Kit</title></head>
  <body><p>Open the URL printed in your terminal. It signs you in.</p></body>
</html>
`

const signInPage = () => new Response(SIGN_IN_PAGE, { status: 401, headers: PAGE_HEADERS })
const notFound = () => new Response('Not found', { status: 404 })
const foreignHost = () =>
  new Response(
    'Refused: open this server as 127.0.0.1 or localhost. --allow-remote accepts other names.',
    { status: 403 },
  )

/** A file below `dir`, or 404 for a name that resolves anywhere else. */
async function fileResponse(dir: string, name: string, headers?: Record<string, string>) {
  const path = resolve(dir, name)
  const within = relative(dir, path)
  if (!within || within.startsWith('..') || isAbsolute(within)) return notFound()
  let body
  try {
    body = await readFile(path)
  } catch {
    return notFound()
  }
  return new Response(new Uint8Array(body), {
    headers: {
      // Revalidated, so an upgraded package never runs against a stale panel.
      'cache-control': 'no-cache',
      'content-type': CONTENT_TYPES[extname(path)] ?? 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  })
}

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text)
  } catch {
    return null
  }
}

export function createUpApp(options: UpAppOptions): (request: Request) => Promise<Response> {
  const { db, token, secret, port, loopbackOnly, features, panelDir, assetsDir } = options
  // Per port, so a second `up` on this machine does not sign the first one out.
  const cookie = `admin_kit_up_${port}`
  const identity = tokenIdentity<HonoKitCtx>({
    tokens: [{ name: 'up', token }],
    cookieName: cookie,
    request: (ctx) => ctx.request,
  })
  const host = honoHost({
    store: createDrizzleStore<HonoKitCtx>({
      db,
      tables: defineDrizzleSqliteTables(upModels(features)),
    }),
    identity,
    secret,
  })
  const [first, ...rest] = features
  const api = createHonoAdapter({
    host,
    basePath: BASE_PATH,
    addons: [
      waitlistDefinition({ host }),
      ...(first !== undefined
        ? [
            earlyAccessDefinition({ host, features: [first, ...rest] }),
            featuresDefinition({
              host,
              // `labs`, so an operator can set every part of a flag here,
              // opt-in included.
              registry: Object.fromEntries(
                features.map((key) => [key, { default: false, labs: true }]),
              ),
            }),
          ]
        : []),
    ],
  })

  const signedIn = async (request: Request) =>
    Boolean(await identity.getUser({ request, env: {}, executionCtx: undefined }))

  /** `GET /?token=`: the only place a token is read from a URL. */
  async function login(url: URL): Promise<Response> {
    const presented = url.searchParams.get('token') ?? ''
    // Also keeps anything a header cannot carry out of the request below.
    const valid =
      COOKIE_SAFE.test(presented) &&
      (await signedIn(new Request(url, { headers: { authorization: `Bearer ${presented}` } })))
    if (!valid) return signInPage()
    const secure = url.protocol === 'https:' ? '; Secure' : ''
    return new Response(null, {
      status: 303,
      headers: {
        location: '/',
        'set-cookie': `${cookie}=${presented}; HttpOnly; SameSite=Lax; Path=/${secure}`,
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    })
  }

  return async (request) => {
    if (loopbackOnly && !isLoopbackHostHeader(request.headers.get('host'))) return foreignHost()
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === BASE_PATH || pathname.startsWith(`${BASE_PATH}/`)) {
      return api.fetch(request)
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') return notFound()
    if (pathname === '/') {
      if (url.searchParams.has('token')) return login(url)
      if (!(await signedIn(request))) return signInPage()
      return fileResponse(panelDir, 'index.html', PAGE_HEADERS)
    }
    if (pathname === '/panel.js') return fileResponse(panelDir, 'panel.js')
    if (pathname === '/admin.css') return fileResponse(assetsDir, 'admin.css')
    if (pathname.startsWith('/fonts/')) {
      // The URL parser has folded `..` segments; an encoded slash is still here.
      const name = decoded(pathname.slice('/fonts/'.length))
      return name === null ? notFound() : fileResponse(join(assetsDir, 'fonts'), name)
    }
    return notFound()
  }
}
