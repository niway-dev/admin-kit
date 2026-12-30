import {
  createDrizzleStore,
  defineDrizzleSqliteTables,
  sqliteMigrationSql,
} from '@admin-kit/core/adapters/drizzle'
import { createHonoAdapter, honoHost, type HonoKitCtx } from '@admin-kit/core/adapters/hono'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { composeIdentity, type IdentityPort } from '@admin-kit/core'
import {
  buildModels as earlyAccessModels,
  earlyAccessDefinition,
} from '@admin-kit/early-access/definition'
import { buildModels as featuresModels, featuresDefinition } from '@admin-kit/features/definition'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it, vi } from 'vitest'
import { run } from './index'
import type { Io } from './types'

// The operator commands against a real host: Hono routes, Drizzle on SQLite and
// token identity, called in process through the injected fetch.

const OPS = 'ops-token-0123456789abcdef0123456789'
const READER = 'read-token-0123456789abcdef012345678'
const WRONG = 'bad-token-0123456789abcdef0123456789'
const BASE = '/api/admin-kit'
const PERSON = { id: 'user-ada', email: 'ada@example.com', name: 'Ada', role: null }

async function setup() {
  const client = createClient({ url: ':memory:' })
  const models = [...waitlistModels({}), ...earlyAccessModels({}), ...featuresModels()]
  for (const statement of sqliteMigrationSql(models)) await client.execute(statement)
  /** People to grant features to; `x-person` stands in for their session. */
  const directory: IdentityPort<HonoKitCtx> = {
    id: 'directory',
    getUser: async (ctx) => (ctx.request.headers.has('x-person') ? PERSON : null),
    findUserById: async (_, id) => (id === PERSON.id ? PERSON : null),
    findUserByEmail: async (_, email) => (email === PERSON.email ? PERSON : null),
    findUsersByIds: async (_, ids) => (ids.includes(PERSON.id) ? [PERSON] : []),
  }
  const host = honoHost({
    store: createDrizzleStore<HonoKitCtx>({
      db: drizzle(client),
      tables: defineDrizzleSqliteTables(models),
    }),
    identity: composeIdentity([
      tokenIdentity<HonoKitCtx>({
        tokens: [
          { name: 'ops-agent', token: OPS },
          { name: 'reporter', token: READER, readOnly: true },
        ],
        request: (ctx) => ctx.request,
      }),
      directory,
    ]),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })
  const onApprove = vi.fn()
  const app = createHonoAdapter({
    host,
    addons: [
      waitlistDefinition({ host, maxBatchSize: 2, hooks: { onApprove } }),
      earlyAccessDefinition({ host, features: ['beta-dashboard'] }),
      featuresDefinition({ host, registry: { 'new-editor': { default: false, labs: true } } }),
    ],
  })

  const post = (path: string, body: unknown, token?: string) =>
    app.request(`${BASE}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
  /** A call a signed-in person makes: a token never acts as one. */
  const asPerson = (path: string, body: unknown) =>
    app.request(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-person': 'ada' },
      body: JSON.stringify(body),
    })
  const join = async (...emails: string[]) => {
    for (const email of emails) expect((await post('/waitlist/join', { email })).status).toBe(200)
  }

  const requests: string[] = []
  /** Runs one command line as `token`, with what it printed. */
  const cli = async (line: string, token: string | null = OPS, overrides: Partial<Io> = {}) => {
    const stdout: string[] = []
    const stderr: string[] = []
    const code = await run(line.split(' '), {
      write: (text) => void stdout.push(text),
      writeError: (text) => void stderr.push(text),
      env: {
        ADMIN_KIT_URL: 'http://kit.test',
        ADMIN_KIT_BASE_PATH: BASE,
        ...(token ? { ADMIN_KIT_TOKEN: token } : {}),
      },
      apiFetch: async (url, init) => {
        const { pathname } = new URL(url)
        requests.push(`${init?.method} ${pathname.slice(BASE.length)}`)
        return app.request(url, init)
      },
      ...overrides,
    })
    const out = stdout.join('\n')
    const err = stderr.join('\n')
    return {
      code,
      out,
      err,
      /** The one JSON document of `--json` output. */
      data: () => {
        expect(stdout).toHaveLength(1)
        return JSON.parse(out)
      },
      error: () => {
        expect(stderr).toHaveLength(1)
        return JSON.parse(err).error
      },
    }
  }

  return { cli, join, post, asPerson, onApprove, requests }
}

describe('waitlist commands', () => {
  it('lists as JSON and approves through the API, running the hook', async () => {
    const { cli, join, onApprove } = await setup()
    await join('ada@example.com')

    const listed = await cli('waitlist list --json')
    expect(listed).toMatchObject({ code: 0, err: '' })
    expect(listed.data()).toMatchObject({
      total: 1,
      entries: [{ email: 'ada@example.com', status: 'pending' }],
    })
    const { id } = listed.data().entries[0]

    const approved = await cli(`waitlist approve ${id} --json`)
    expect(approved.code).toBe(0)
    expect(approved.data()).toMatchObject({ entry: { id, status: 'approved' } })
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect((await cli('waitlist stats --json')).data()).toMatchObject({ total: 1, approved: 1 })
  })

  it('prints a table and one line per decision for people', async () => {
    const { cli, join, onApprove } = await setup()
    await join('ada@example.com')
    const listed = await cli('waitlist list --status pending --search ada --limit 5 --offset 0')
    expect(listed.out.split('\n')[0]).toMatch(/^ID\s+EMAIL\s+STATUS\s+CREATED$/)
    expect(listed.out).toContain('ada@example.com  pending')
    expect(listed.out).toContain('1 of 1 (offset 0)')

    const { id } = (await cli('waitlist list --json')).data().entries[0]
    onApprove.mockRejectedValueOnce(new Error('invite service down\u001b[31m'))
    const approved = await cli(`waitlist approve ${id}`)
    expect(approved.code).toBe(0)
    expect(approved.out).toBe(
      `approved ${id} ada@example.com; hook failed: invite service down [31m`,
    )
  })

  it('splits a bulk decision into batches of maxBatchSize', async () => {
    const { cli, join, requests } = await setup()
    await join('a@example.com', 'b@example.com', 'c@example.com')
    const { entries } = (await cli('waitlist list --json')).data()
    const ids = entries.map((entry: { id: string }) => entry.id)

    requests.length = 0
    const rejected = await cli(`waitlist reject ${ids.join(' ')} missing --json`)
    expect(rejected.code).toBe(0)
    expect(rejected.data().updated).toHaveLength(3)
    expect(rejected.data().notFound).toEqual(['missing'])
    expect(requests).toEqual([
      'GET /waitlist/config',
      'POST /waitlist/bulk-reject',
      'POST /waitlist/bulk-reject',
    ])

    const again = await cli(`waitlist approve ${ids[0]} ${ids[1]}`)
    // Only a pending entry can be approved.
    expect(again.out).toBe(`approved 0, skipped 2 (${ids[0]} is rejected, ${ids[1]} is rejected)`)
  })

  it('reports what was applied when a later batch fails', async () => {
    const { cli, join, post } = await setup()
    await join('a@example.com', 'b@example.com', 'c@example.com')
    const { entries } = (await cli('waitlist list --json')).data()
    const ids = entries.map((entry: { id: string }) => entry.id)
    let sent = 0
    const result = await cli(`waitlist approve ${ids.join(' ')} --json`, OPS, {
      apiFetch: async (url, init) => {
        if (url.endsWith('/waitlist/config')) {
          return Response.json({ maxBatchSize: 2 })
        }
        if (++sent === 2) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
        return post('/waitlist/bulk-approve', JSON.parse(init!.body as string), OPS)
      },
    })
    expect(result.code).toBe(1)
    expect(result.data().updated).toHaveLength(2)
    expect(result.error()).toMatchObject({ code: 'NETWORK_ERROR', status: 0 })
  })
})

describe('early access commands', () => {
  it('lists, approves and revokes requests', async () => {
    const { cli, asPerson } = await setup()
    await asPerson('/early-access/request', { feature: 'beta-dashboard' })
    const listed = await cli('early-access list --feature beta-dashboard --json')
    const { id } = listed.data().entries[0]
    expect((await cli('early-access list --status pending')).out).toContain('beta-dashboard')

    expect((await cli(`early-access approve ${id}`)).out).toBe(`approved ${id}`)
    const revoked = await cli(`early-access revoke ${id} --json`)
    expect(revoked.data()).toMatchObject({ entry: { status: 'revoked' } })
    const rejected = await cli(`early-access reject ${id} --json`)
    expect(rejected.code).toBe(1)
    expect(rejected.error()).toMatchObject({ status: 409 })
    expect((await cli('early-access stats --json')).data()).toMatchObject({ total: 1, revoked: 1 })
  })
})

describe('feature commands', () => {
  it('sets a flag, keeping opt-in unless told otherwise, and manages grants', async () => {
    const { cli } = await setup()
    const state = async () => (await cli('features list --json')).data().features[0]

    expect((await cli('features set new-editor --mode targeted --opt-in')).out).toBe(
      'set new-editor: mode targeted, opt-in allowed',
    )
    await cli('features set new-editor --mode off')
    expect(await state()).toMatchObject({ mode: 'off', optInAllowed: true })
    await cli('features set new-editor --mode targeted --no-opt-in')
    expect(await state()).toMatchObject({ mode: 'targeted', optInAllowed: false })

    expect((await cli(`features grant new-editor --email ${PERSON.email}`)).out).toBe(
      `granted new-editor to ${PERSON.id}`,
    )
    const grants = await cli('features grants new-editor --limit 10 --json')
    expect(grants.data()).toMatchObject({ total: 1, grants: [{ userId: PERSON.id }] })
    expect((await cli('features grants new-editor')).out).toContain(PERSON.email)
    expect((await cli('features stats')).out).toContain('grants: 1')
    expect((await cli(`features revoke new-editor ${PERSON.id}`)).out).toBe(
      `revoked new-editor from ${PERSON.id}`,
    )
    expect((await cli('features list')).out).toMatch(/new-editor\s+targeted\s+no\s+0/)

    const unknown = await cli('features set nope --mode on --json')
    expect(unknown.code).toBe(1)
    expect(unknown.error().status).toBeGreaterThanOrEqual(400)
  })
})

describe('tokens and errors', () => {
  it('lets a read-only token list but not approve', async () => {
    const { cli, join, onApprove } = await setup()
    await join('ada@example.com')
    const listed = await cli('waitlist list --json', READER)
    expect(listed.code).toBe(0)
    const { id } = listed.data().entries[0]

    const approved = await cli(`waitlist approve ${id} --json`, READER)
    expect(approved).toMatchObject({ code: 1, out: '' })
    expect(approved.error()).toMatchObject({ status: 401 })
    expect(onApprove).not.toHaveBeenCalled()
  })

  it('exits 1 on a wrong token or none, without printing it', async () => {
    const { cli } = await setup()
    const wrong = await cli('waitlist list --json', WRONG)
    expect(wrong).toMatchObject({ code: 1, out: '' })
    expect(wrong.error()).toMatchObject({ status: 401 })
    expect((await cli('waitlist list', null)).err).toContain('Check ADMIN_KIT_TOKEN')
  })

  it('never prints the token, even when something quotes it', async () => {
    const { cli } = await setup()
    const echo: Partial<Io> = {
      apiFetch: async (_, init) =>
        Response.json(
          { code: 'ECHO', message: (init!.headers as Record<string, string>).authorization },
          { status: 400 },
        ),
    }
    const runs = [
      await cli('waitlist list', OPS, echo),
      await cli('waitlist list --json', OPS, echo),
      await cli(`waitlist list --token ${WRONG}`, null, echo),
      await cli(`waitlist list --token=${WRONG} --json`, null, echo),
      await cli(`waitlist ${OPS}`),
      await cli('waitlist list', OPS, {
        apiFetch: async () => {
          throw new Error(`boom ${OPS}`)
        },
      }),
    ]
    for (const { out, err } of runs) {
      expect(`${out}\n${err}`).not.toContain(OPS)
      expect(`${out}\n${err}`).not.toContain(WRONG)
      expect(err).toContain('[redacted]')
    }
    const broken = await cli('waitlist list --json', 'two words-0123456789abcdef0123456789')
    expect(broken.code).toBe(2)
    expect(broken.err).not.toContain('two words')
  })

  it('redacts a token that JSON escapes', async () => {
    const { cli } = await setup()
    const token = 'quote"and\\backslash\\-0123456789abcdef\\'
    const echo: Partial<Io> = {
      apiFetch: async (_, init) => {
        const { authorization } = init!.headers as Record<string, string>
        return Response.json({ code: 'ECHO', message: authorization }, { status: 400 })
      },
    }
    for (const line of ['waitlist list', 'waitlist list --json']) {
      const { err } = await cli(line, token, echo)
      expect(err).not.toContain('backslash')
      expect(err).toContain('Bearer [redacted]')
    }
    const json = await cli('waitlist list --json', token, echo)
    expect(json.error()).toMatchObject({ message: 'Bearer [redacted]' })
    const data = await cli('waitlist stats --json', token, {
      apiFetch: async () => Response.json({ echoed: token }),
    })
    expect(data.data()).toEqual({ echoed: '[redacted]' })
  })

  it('warns when the token travels unencrypted, except to this machine or with --json', async () => {
    const { cli } = await setup()
    const at = (url: string, line = 'waitlist stats', token: string | null = OPS) =>
      cli(`${line} --url ${url}`, token)
    const remote = await at('http://kit.test')
    expect(remote).toMatchObject({
      code: 0,
      err: 'admin-kit: warning: the token is sent unencrypted over http',
    })
    for (const url of [
      'http://localhost:3000',
      'http://app.localhost',
      'http://127.0.0.1:3000',
      'http://[::1]:3000',
      'https://kit.test',
    ]) {
      expect((await at(url)).err, url).toBe('')
    }
    expect((await at('http://127.0.0.1.example.com')).err).toContain('unencrypted')
    expect((await at('http://kit.test', 'waitlist stats --json')).err).toBe('')
    expect((await at('http://kit.test', 'waitlist stats', null)).err).not.toContain('unencrypted')
  })

  it('reads --json after -- as an argument', async () => {
    const { cli } = await setup()
    const result = await cli('waitlist approve -- --json')
    expect(result.code).toBe(1)
    expect(result.err).toContain('admin-kit: Entry not found')
  })

  it('takes flags over the environment', async () => {
    const { cli } = await setup()
    const listed = await cli(
      `--url http://kit.test/ waitlist list --base-path api/admin-kit/ --token ${OPS}`,
      null,
    )
    expect(listed).toMatchObject({ code: 0, out: 'no entries (total 0, offset 0)' })
  })

  it('reports a server that is not the API, and one it cannot reach', async () => {
    const { cli } = await setup()
    const answering = (response: () => Response) =>
      cli('waitlist list --json', OPS, { apiFetch: async () => response() })
    expect((await answering(() => new Response('<html></html>'))).error()).toMatchObject({
      code: 'INVALID_RESPONSE',
      status: 200,
    })
    expect((await answering(() => new Response(null, { status: 302 }))).error()).toMatchObject({
      code: 'REDIRECT',
      status: 302,
    })

    const refused = await cli('waitlist list', OPS, {
      apiFetch: async () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } })
      },
    })
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('cannot reach http://kit.test: ECONNREFUSED')

    const slow = await cli('waitlist approve x --json', OPS, {
      apiFetch: async () => {
        throw new DOMException('timed out', 'TimeoutError')
      },
    })
    expect(slow.error()).toMatchObject({ code: 'TIMEOUT' })
  })

  it('exits 2 on a usage error, before any request', async () => {
    const { cli, requests } = await setup()
    for (const line of [
      'waitlist',
      'waitlist nope',
      'waitlist constructor',
      'waitlist approve',
      'waitlist stats extra',
      'waitlist stats --status pending',
      'waitlist list --limit ten',
      'waitlist list --cwd .',
      'features set new-editor',
      'features set new-editor --mode on --opt-in --no-opt-in',
      'features grant new-editor',
      'features grant new-editor --user a --email b@example.com',
      'features revoke new-editor',
      'init --json',
    ]) {
      expect((await cli(line)).code, line).toBe(2)
    }
    expect((await cli('waitlist nope --json')).error()).toMatchObject({ code: 'USAGE' })
    for (const url of [
      '',
      'not a url',
      'ftp://kit.test',
      'http://user:secret@kit.test',
      'http://kit.test?key=secret',
      'http://kit.test/?',
      'http://kit.test#secret',
    ]) {
      const result = await cli('waitlist list', OPS, { env: { ADMIN_KIT_URL: url } })
      expect(result.code, url).toBe(2)
      expect(result.err).not.toContain('secret')
    }
    expect(requests).toEqual([])
  })

  it('prints the usage for --help', async () => {
    const { cli } = await setup()
    const help = await cli('waitlist --help')
    expect(help.code).toBe(0)
    expect(help.out).toContain('ADMIN_KIT_TOKEN')
  })
})
