import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { admin } from 'better-auth/plugins'
import { createRequire } from 'node:module'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import * as z from 'zod'
import { describe, expect, it } from 'vitest'
import { composeIdentity } from '../identity'
import type { AddonDefinition, IdentityPort, ModelDefinition } from '../ports'
import {
  betterAuthIdentity,
  betterAuthSchemaPort,
  betterAuthStore,
  toBetterAuthPlugin,
  type BetterAuthCtx,
  type ToBetterAuthPluginOptions,
} from './better-auth'

// Vite 5 does not know `node:sqlite` is a builtin and fails to resolve a static import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSyncType
}

const ORIGIN = 'http://localhost:3000'

// Better Auth keeps its memory rate limiter in a module-level Map, which
// `isolate: false` shares across test files: each harness signs up from its own
// address. The second octet keeps this file's addresses apart from other harnesses'.
let harnessCount = 0
const nextHarnessIp = () => {
  harnessCount += 1
  return `10.4.${harnessCount >> 8}.${harnessCount & 255}`
}

const noteModel: ModelDefinition = {
  key: 'demoNote',
  defaultName: 'demoNote',
  fields: {
    body: { type: 'string', required: true },
    authorId: {
      type: 'string',
      required: false,
      input: false,
      index: true,
      references: { model: 'user', field: 'id', onDelete: 'set null' },
    },
    createdAt: { type: 'date', required: true, input: false, defaultValue: () => new Date() },
  },
  indexes: [{ fields: ['authorId', 'createdAt'] }],
}

/** A small host-neutral add-on: what `toBetterAuthPlugin` has to mount unchanged. */
const notes: AddonDefinition<BetterAuthCtx> & { id: 'notes' } = {
  id: 'notes',
  models: [noteModel],
  routes: [
    {
      id: 'notesCreate',
      method: 'POST',
      path: '/notes/create',
      auth: 'optional-user',
      input: z.object({ body: z.string().min(1).max(200) }),
      rateLimit: { key: 'notes-create', window: 60, max: 2 },
      async handler({ ctx, input, user }) {
        const note = await betterAuthStore
          .store<{ id: string; body: string }>(ctx, 'demoNote')
          .create({ body: input.body, authorId: user?.id ?? null, createdAt: new Date() })
        return { id: note.id, body: note.body }
      },
    },
    {
      id: 'notesList',
      method: 'GET',
      path: '/notes/list',
      auth: 'admin',
      input: z.object({ limit: z.coerce.number().int().min(1).max(50).optional() }),
      async handler({ ctx, input }) {
        const rows = await betterAuthStore
          .store<{ body: string }>(ctx, 'demoNote')
          .findMany({ limit: input.limit ?? 50, sortBy: { field: 'createdAt', direction: 'asc' } })
        return { notes: rows.map((row) => row.body) }
      },
    },
    {
      id: 'notesWho',
      method: 'GET',
      path: '/notes/who',
      auth: 'user',
      async handler({ ctx, user }) {
        const ref = await betterAuthIdentity.findUserById!(ctx, user!.id)
        return { ref }
      },
    },
  ],
}

async function harness(
  pluginOptions: ToBetterAuthPluginOptions = {},
  authOptions: Partial<BetterAuthOptions> = {},
) {
  const harnessIp = nextHarnessIp()
  const sqlite = new DatabaseSync(':memory:')
  const plugin = toBetterAuthPlugin(notes, pluginOptions)
  const options = {
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-123',
    database: sqlite,
    // Plain text instead of scrypt: no test here asserts on hashing, and scrypt
    // was most of the suite's CPU time.
    emailAndPassword: {
      enabled: true,
      password: {
        hash: async (password: string) => password,
        verify: async ({ hash, password }: { hash: string; password: string }) => hash === password,
      },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [admin(), plugin],
    ...authOptions,
  }
  const { runMigrations } = await getMigrations(options)
  await runMigrations()
  const auth = betterAuth(options)

  const call = (method: 'GET' | 'POST', path: string, body?: unknown, headers?: HeadersInit) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          ...Object.fromEntries(new Headers(headers)),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )

  async function sessionFor(email: string, role?: string) {
    const response = await call(
      'POST',
      '/sign-up/email',
      { email, name: 'Person', password: 'correct-horse-battery' },
      { 'x-forwarded-for': harnessIp },
    )
    if (!response.ok) throw new Error(`sign-up failed: ${response.status}`)
    if (role) sqlite.prepare('UPDATE user SET role = ? WHERE email = ?').run(role, email)
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    return new Headers({ cookie })
  }

  return { auth, plugin, sqlite, call, sessionFor }
}

describe('toBetterAuthPlugin', () => {
  it('keys each endpoint by its route id and registers each route limit', async () => {
    const { plugin } = await harness()
    expect(plugin.id).toBe('notes')
    expect(Object.keys(plugin.endpoints)).toEqual(['notesCreate', 'notesList', 'notesWho'])
    expect(plugin.rateLimit).toHaveLength(1)
    expect(plugin.rateLimit[0]!.pathMatcher('/notes/create')).toBe(true)
    expect(plugin.rateLimit[0]!.pathMatcher('/notes/list')).toBe(false)
    expect(toBetterAuthPlugin(notes, { rateLimit: false }).rateLimit).toEqual([])
  })

  it('refuses an empty access policy chain at construction', () => {
    expect(() => toBetterAuthPlugin(notes, { admin: { policies: [] } })).toThrow(/empty/)
  })

  it('refuses two routes with one id', () => {
    const twice = { ...notes, routes: [notes.routes[0]!, notes.routes[0]!] }
    expect(() => toBetterAuthPlugin(twice)).toThrow(/twice/)
  })

  it('serves a route end to end through the Better Auth store and session', async () => {
    const { call, sessionFor } = await harness()
    const headers = await sessionFor('author@example.com')
    const created = await call('POST', '/notes/create', { body: 'hello' }, headers)
    expect(created.status).toBe(200)
    expect(await created.json()).toMatchObject({ body: 'hello' })

    const who = await call('GET', '/notes/who', undefined, headers)
    expect(await who.json()).toEqual({
      ref: {
        id: expect.any(String),
        email: 'author@example.com',
        name: 'Person',
        emailVerified: false,
      },
    })
  })

  it('maps kit errors to the HTTP status and code of the existing plugins', async () => {
    const { call, sessionFor } = await harness()
    const anonymous = await call('GET', '/notes/list')
    expect(anonymous.status).toBe(401)
    expect(await anonymous.json()).toMatchObject({ code: 'UNAUTHORIZED' })

    const member = await call('GET', '/notes/list', undefined, await sessionFor('m@example.com'))
    expect(member.status).toBe(403)
    expect(await member.json()).toMatchObject({ code: 'NOT_AN_ADMIN' })

    const adminHeaders = await sessionFor('a@example.com', 'admin')
    await call('POST', '/notes/create', { body: 'one' })
    const listed = await call('GET', '/notes/list', undefined, adminHeaders)
    expect(listed.status).toBe(200)
    expect(await listed.json()).toEqual({ notes: ['one'] })

    const whoAnonymous = await call('GET', '/notes/who')
    expect(whoAnonymous.status).toBe(401)
  })

  it('lets Better Auth validate first, as the existing plugins do', async () => {
    const { call } = await harness()
    // Anonymous and malformed: Better Auth's own 400 comes before the 401.
    const response = await call('GET', '/notes/list?limit=500')
    expect(response.status).toBe(400)
    const invalidBody = await call('POST', '/notes/create', { body: '' })
    expect(invalidBody.status).toBe(400)
  })

  it('enforces route limits through Better Auth rate limiter', async () => {
    const { call } = await harness(
      {},
      {
        rateLimit: { enabled: true, storage: 'memory' },
        advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
      },
    )
    const ip = { 'cf-connecting-ip': '203.0.113.5' }
    expect((await call('POST', '/notes/create', { body: 'a' }, ip)).status).toBe(200)
    expect((await call('POST', '/notes/create', { body: 'b' }, ip)).status).toBe(200)
    expect((await call('POST', '/notes/create', { body: 'c' }, ip)).status).toBe(429)
  })

  it('takes another identity in front of the Better Auth session', async () => {
    const edge: IdentityPort<BetterAuthCtx> = {
      id: 'edge',
      async getUser(ctx) {
        return ctx.request?.headers.get('x-test-operator') === 'yes'
          ? { id: 'op-1', email: 'op@corp.example', role: 'admin', emailVerified: true }
          : null
      },
    }
    const { call, sessionFor } = await harness({
      identity: composeIdentity([edge, betterAuthIdentity]),
    })
    const viaEdge = await call('GET', '/notes/list', undefined, { 'x-test-operator': 'yes' })
    expect(viaEdge.status).toBe(200)
    const viaSession = await call(
      'GET',
      '/notes/list',
      undefined,
      await sessionFor('x@e.com', 'admin'),
    )
    expect(viaSession.status).toBe(200)
    expect((await call('GET', '/notes/list')).status).toBe(401)
  })

  it('verifies captcha on routes that ask for it', async () => {
    const guarded = {
      ...notes,
      routes: notes.routes.map((route) =>
        route.id === 'notesCreate' ? { ...route, captcha: true } : route,
      ),
    }
    const sqlite = new DatabaseSync(':memory:')
    const plugin = toBetterAuthPlugin(guarded, {
      captcha: {
        id: 'test',
        verify: async ({ token }) => (token === 'good' ? { ok: true } : { ok: false }),
      },
    })
    const options = {
      baseURL: ORIGIN,
      secret: 'test-secret-test-secret-test-secret-123',
      database: sqlite,
      rateLimit: { enabled: false },
      logger: { disabled: true },
      plugins: [plugin],
    }
    await (await getMigrations(options)).runMigrations()
    const auth = betterAuth(options)
    const post = (headers: Record<string, string>) =>
      auth.handler(
        new Request(`${ORIGIN}/api/auth/notes/create`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...headers },
          body: JSON.stringify({ body: 'hi' }),
        }),
      )
    const missing = await post({})
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ code: 'CAPTCHA_REQUIRED' })
    const bad = await post({ 'x-captcha-response': 'bad' })
    expect(bad.status).toBe(403)
    expect(await bad.json()).toMatchObject({ code: 'CAPTCHA_FAILED' })
    expect((await post({ 'x-captcha-response': 'good' })).status).toBe(200)
  })
})

describe('betterAuthSchemaPort', () => {
  it('emits the model as a Better Auth table with its index', () => {
    const schema = betterAuthSchemaPort.emit([noteModel])
    expect(schema.demoNote).toEqual({
      modelName: 'demoNote',
      fields: noteModel.fields,
      indexes: [{ fields: ['authorId', 'createdAt'] }],
    })
  })

  it('applies the host renames like mergeSchema', async () => {
    const schema = betterAuthSchemaPort.emit([noteModel], {
      demoNote: { modelName: 'notes', fields: { body: 'note_body' } },
    })
    expect(schema.demoNote!.modelName).toBe('notes')
    expect(schema.demoNote!.fields.body).toMatchObject({ fieldName: 'note_body' })

    // The renamed table still serves the logical names.
    const { call, sqlite } = await harness({
      schema: { demoNote: { modelName: 'notes', fields: { body: 'note_body' } } },
    })
    expect((await call('POST', '/notes/create', { body: 'renamed' })).status).toBe(200)
    expect(sqlite.prepare('SELECT note_body FROM notes').all()).toEqual([{ note_body: 'renamed' }])
  })
})

describe('betterAuthIdentity', () => {
  it('looks users up by id, email and ids over the user table', async () => {
    const { auth, sessionFor } = await harness()
    await sessionFor('ada@example.com')
    await sessionFor('bob@example.com')
    const context = await auth.$context
    const ctx = {
      adapter: context.adapter,
      logger: context.logger,
      request: null,
      endpoint: null,
      secret: context.secret,
      options: context.options,
    } as BetterAuthCtx
    const ada = await betterAuthIdentity.findUserByEmail!(ctx, 'ada@example.com')
    expect(ada).toMatchObject({ email: 'ada@example.com', name: 'Person' })
    expect(await betterAuthIdentity.findUserById!(ctx, ada!.id)).toEqual(ada)
    expect(await betterAuthIdentity.findUserById!(ctx, 'missing')).toBeNull()
    const both = await betterAuthIdentity.findUsersByIds!(ctx, [ada!.id, 'missing'])
    expect(both).toEqual([ada])
    expect(await betterAuthIdentity.findUsersByIds!(ctx, [])).toEqual([])
    // No request, no session.
    expect(await betterAuthIdentity.getUser(ctx)).toBeNull()
  })
})
