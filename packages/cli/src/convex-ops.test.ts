import { composeIdentity, roleAdminCheck } from '@admin-kit/core'
import {
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  createConvexBridgeStore,
  createConvexInternalStore,
  defineConvexTables,
  mountConvexHttpRoutes,
} from '@admin-kit/core/adapters/convex'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { buildModels as featuresModels, featuresDefinition } from '@admin-kit/features/definition'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fakeConvexDb,
  fakeDefineTable,
  type FakeTable,
  fakeValidators,
} from '../../core/src/adapters/convex.fake'
import { CONVEX_ADDONS, CONVEX_BASE_PATH } from './addons'
import { run } from './index'
import { cleanupTempDirs, convexApp, fakeIo, writeFiles } from './test-app'
import { convexHttpSnippet } from './templates'

// The operator commands, unchanged, against a Convex host: the routes mounted on
// an `httpRouter`, the store bridged to the internal query and mutation over an
// in-memory database, and token identity. Called in process through `apiFetch`.

const OPS = 'ops-token-0123456789abcdef0123456789'
const READER = 'read-token-0123456789abcdef012345678'
const PERSON = { id: 'user-ada', email: 'ada@example.com', name: 'Ada', role: null }

type Handler = (ctx: object, request: Request) => Promise<Response>

afterEach(cleanupTempDirs)

function setup() {
  const models = [...waitlistModels({}), ...featuresModels()]
  const fake = fakeConvexDb(
    defineConvexTables(models, { defineTable: fakeDefineTable, v: fakeValidators }) as Record<
      string,
      FakeTable
    >,
  )
  const internal = createConvexInternalStore({ models })
  const host = convexHost<ConvexKitCtx>({
    store: createConvexBridgeStore({
      refs: { query: 'read', mutation: 'write' },
      runQuery: (_, __, args) => internal.query({ db: fake.db }, args),
      runMutation: (_, __, args) => internal.mutation({ db: fake.db }, args),
    }),
    identity: composeIdentity<ConvexKitCtx>([
      tokenIdentity<ConvexKitCtx>({
        tokens: [
          { name: 'operator', token: OPS },
          { name: 'reporter', token: READER, readOnly: true },
        ],
        request: (ctx) => ctx.request,
      }),
      convexIdentity<ConvexKitCtx>({
        getUser: async () => null,
        findUserById: async (_, id) => (id === PERSON.id ? PERSON : null),
        findUserByEmail: async (_, email) => (email === PERSON.email ? PERSON : null),
        findUsersByIds: async (_, ids) => (ids.includes(PERSON.id) ? [PERSON] : []),
      }),
    ]),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })

  const onApprove = vi.fn()
  const routes = new Map<string, Handler>()
  mountConvexHttpRoutes(
    { route: ({ method, path, handler }) => void routes.set(`${method} ${path}`, handler) },
    {
      addons: [
        waitlistDefinition({ host, hooks: { onApprove } }),
        featuresDefinition({ host, registry: { 'new-editor': { default: false, labs: true } } }),
      ],
      runtime: {
        identity: host,
        admin: roleAdminCheck(),
        request: host.request,
        logger: host.logger,
      },
      httpAction: (handler: Handler) => handler,
    },
  )

  /** What the deployment's `.convex.site` answers. */
  const serve = async (url: string, init?: RequestInit) => {
    const request = new Request(url, init)
    const handler = routes.get(`${request.method} ${new URL(url).pathname}`)
    return handler ? handler({}, request) : new Response(null, { status: 404 })
  }

  const cli = async (line: string, token = OPS) => {
    const stdout: string[] = []
    const stderr: string[] = []
    const code = await run(line.split(' '), {
      write: (text) => void stdout.push(text),
      writeError: (text) => void stderr.push(text),
      env: {
        ADMIN_KIT_URL: 'https://app.convex.site',
        ADMIN_KIT_BASE_PATH: CONVEX_BASE_PATH,
        ADMIN_KIT_TOKEN: token,
      },
      apiFetch: serve,
    })
    return { code, out: stdout.join('\n'), err: stderr.join('\n') }
  }
  const json = async (line: string) => {
    const result = await cli(`${line} --json`)
    expect(result).toMatchObject({ code: 0, err: '' })
    return JSON.parse(result.out)
  }
  const join = async (email: string) => {
    const response = await serve(`https://app.convex.site${CONVEX_BASE_PATH}/waitlist/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email }),
    })
    expect(response.status).toBe(200)
  }

  return { cli, json, join, serve, onApprove }
}

describe('operator commands against a Convex deployment', () => {
  it('lists the waitlist and approves an entry, running the hook', async () => {
    const { cli, json, join, onApprove } = setup()
    await join('grace@example.com')

    const { entries, total } = await json('waitlist list')
    expect(total).toBe(1)
    expect(entries).toMatchObject([{ email: 'grace@example.com', status: 'pending' }])

    expect((await cli(`waitlist approve ${entries[0].id}`)).code).toBe(0)
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect((await json('waitlist list --status approved')).total).toBe(1)
    expect((await cli('waitlist list')).out).toContain('grace@example.com')
  })

  it('lists and sets a feature flag, and grants it by email', async () => {
    const { cli, json } = setup()
    expect((await json('features list')).features).toMatchObject([
      { key: 'new-editor', mode: 'targeted', optInAllowed: false, grants: 0 },
    ])

    const set = await cli('features set new-editor --mode targeted --opt-in')
    expect(set).toMatchObject({ code: 0, out: 'set new-editor: mode targeted, opt-in allowed' })
    expect((await cli(`features grant new-editor --email ${PERSON.email}`)).code).toBe(0)
    expect((await json('features list')).features).toMatchObject([
      { key: 'new-editor', mode: 'targeted', optInAllowed: true, grants: 1 },
    ])
  })

  it('refuses an unknown token, and a write with a read-only one', async () => {
    const { cli } = setup()
    const unknown = await cli('waitlist list', 'bad-token-0123456789abcdef0123456789')
    expect(unknown.code).toBe(1)
    expect(unknown.err).not.toContain('bad-token')
    expect((await cli('features list', READER)).code).toBe(0)
    expect((await cli('features set new-editor --mode on', READER)).code).toBe(1)
    expect((await cli('features list', READER)).out).toMatch(/new-editor\s+targeted/)
  })

  it('answers what doctor --url probes', async () => {
    const { serve } = setup()
    const root = convexApp()
    await run(['init', '-y'], fakeIo(root))
    await run(['add', 'waitlist', '-y'], fakeIo(root))
    await run(['add', 'features', '-y'], fakeIo(root))
    writeFiles(root, {
      'package.json': JSON.stringify({
        dependencies: {
          convex: '^1.52.0',
          'niway-admin-kit': '1.4.0',
          'niway-admin-kit-convex': '1.4.0',
        },
      }),
      'convex/http.ts': convexHttpSnippet([CONVEX_ADDONS.waitlist!, CONVEX_ADDONS.features!]),
    })
    const io = fakeIo(root, {
      fetch: async (url) => ({ status: (await serve(url)).status }),
    })
    expect(await run(['doctor', '--url', 'https://app.convex.site'], io)).toBe(0)
    expect(io.output.join('\n')).toContain('✓ Waitlist: admin endpoint protected')
    expect(io.output.join('\n')).toContain('✓ Feature flags: admin endpoint protected')
  })
})
