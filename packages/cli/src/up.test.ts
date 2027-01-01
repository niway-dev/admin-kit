import { sqliteMigrationSql } from '@admin-kit/core/adapters/drizzle'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { run } from './index'
import { createIo } from './io'
import { createUpApp, upModels } from './up/app'
import { NEEDS_BUN, runUp, signalled, type UpRuntime } from './up/command'
import type { ServerConfig } from './up/server'
import { closeDatabase } from './up/shared'

const TOKEN = 'up-token-0123456789abcdef0123456789ab'
const WRONG = 'no-token-0123456789abcdef0123456789ab'
const ORIGIN = 'http://127.0.0.1:4000'
const API = `${ORIGIN}/api/admin-kit`

const root = mkdtempSync(join(tmpdir(), 'admin-kit-up-'))
const panelDir = join(root, 'dist', 'up', 'panel')
const assetsDir = join(root, 'dist')
mkdirSync(panelDir, { recursive: true })
mkdirSync(join(assetsDir, 'fonts'))
writeFileSync(join(panelDir, 'index.html'), '<div id="root"></div>')
writeFileSync(join(panelDir, 'panel.js'), 'panel()')
writeFileSync(join(assetsDir, 'admin.css'), '.ak-a{}')
writeFileSync(join(assetsDir, 'fonts', 'a.woff2'), 'font')
writeFileSync(join(root, 'secret.txt'), 'outside')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const HOST = { host: '127.0.0.1:4000' }

async function setup(features: readonly string[] = [], loopbackOnly = true) {
  const client = createClient({ url: ':memory:' })
  for (const statement of sqliteMigrationSql(upModels(features))) await client.execute(statement)
  const app = createUpApp({
    db: drizzle(client),
    token: TOKEN,
    secret: 'a-test-secret-that-is-at-least-32-chars',
    port: 4000,
    loopbackOnly,
    features,
    panelDir,
    assetsDir,
  })
  const get = (path: string, headers?: Record<string, string>) =>
    app(new Request(`${ORIGIN}${path}`, { headers: { ...HOST, ...headers } }))
  const post = (path: string, body: unknown, headers?: Record<string, string>) =>
    app(
      new Request(`${API}${path}`, {
        method: 'POST',
        headers: { ...HOST, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    )
  return { app, get, post }
}

const cookie = { cookie: `admin_kit_up_4000=${TOKEN}` }

describe('up: token login', () => {
  it('turns the printed URL into a cookie and redirects to the URL without the token', async () => {
    const { get } = await setup()
    const response = await get(`/?token=${TOKEN}`)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/')
    expect(response.headers.get('set-cookie')).toBe(
      `admin_kit_up_4000=${TOKEN}; HttpOnly; SameSite=Lax; Path=/`,
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
  })

  it('marks the cookie Secure on an https request', async () => {
    const { app } = await setup([], false)
    const response = await app(new Request(`https://admin.example.com/?token=${TOKEN}`))
    expect(response.headers.get('set-cookie')).toContain('; Secure')
  })

  it.each([WRONG, '', 'a%0Ab', '%E2%9C%93'])('answers 401 and sets nothing for %j', async (bad) => {
    const { get } = await setup()
    const response = await get(`/?token=${bad}`)
    expect(response.status).toBe(401)
    expect(response.headers.get('set-cookie')).toBeNull()
  })

  it('serves the panel only with the cookie', async () => {
    const { get } = await setup()
    const signedOut = await get('/')
    expect(signedOut.status).toBe(401)
    expect(await signedOut.text()).toContain('Open the URL printed in your terminal')
    expect((await get('/', { cookie: `admin_kit_up_4000=${WRONG}` })).status).toBe(401)
    const panel = await get('/', cookie)
    expect(panel.status).toBe(200)
    expect(await panel.text()).toBe('<div id="root"></div>')
  })
})

describe('up: DNS rebinding', () => {
  it.each(['127.0.0.1', '127.0.0.1:4000', 'localhost:4000', 'LocalHost', '[::1]:4000', '[::1]'])(
    'answers a request for %s',
    async (host) => {
      const { get } = await setup()
      expect((await get(`/?token=${TOKEN}`, { host })).status).toBe(303)
    },
  )

  it.each([
    'evil.example',
    'evil.example:4000',
    '127.0.0.1.evil.example',
    'localhost.evil.example',
    '192.168.1.10:4000',
    '::1',
    '',
  ])('refuses a request for %j, before the token or the API', async (host) => {
    const { get, post } = await setup()
    expect((await get(`/?token=${TOKEN}`, { host })).status).toBe(403)
    expect((await get('/api/admin-kit/waitlist/list', { host, ...cookie })).status).toBe(403)
    expect((await get('/panel.js', { host })).status).toBe(403)
    expect((await post('/waitlist/join', { email: 'eve@example.com' }, { host })).status).toBe(403)
  })

  it('answers any name once remote access is allowed', async () => {
    const { get } = await setup([], false)
    expect((await get('/panel.js', { host: 'box.tail.ts.net' })).status).toBe(200)
  })
})

describe('up: two instances', () => {
  it('does not accept the cookie of another port', async () => {
    const { get } = await setup()
    expect((await get('/', { cookie: `admin_kit_up_4001=${TOKEN}` })).status).toBe(401)
  })
})

describe('up: shutdown', () => {
  it('closes the database even when the checkpoint fails', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const close = vi.fn()
    const query = () => {
      throw new Error('database is locked')
    }
    expect(() => closeDatabase({ query, close }, true)).not.toThrow()
    expect(close).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('database is locked'))
    log.mockRestore()
  })

  // A checkpoint that another connection blocks does not throw.
  it.each([
    { busy: 1, warnings: 1 },
    { busy: 0, warnings: 0 },
  ])('warns $warnings time(s) for a checkpoint with busy = $busy', ({ busy, warnings }) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const close = vi.fn()
    const query = () => ({ get: () => ({ busy, log: 4, checkpointed: 3 }) })
    closeDatabase({ query, close }, true)
    expect(close).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledTimes(warnings)
    if (warnings) expect(log).toHaveBeenCalledWith(expect.stringContaining('another connection'))
    log.mockRestore()
  })

  it('stops listening for both signals after the first', async () => {
    const before = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')]
    const stopped = signalled()
    // Called directly: a real signal would reach the test runner too.
    ;(process.listeners('SIGINT').at(-1) as () => void)()
    await stopped
    expect([process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')]).toEqual(before)
  })
})

describe('up: API', () => {
  it('accepts the cookie and refuses a request without it', async () => {
    const { get, post } = await setup()
    expect((await post('/waitlist/join', { email: 'ada@example.com' })).status).toBe(200)
    expect((await get('/api/admin-kit/waitlist/list')).status).toBe(401)

    const list = await get('/api/admin-kit/waitlist/list', cookie)
    expect(list.status).toBe(200)
    const { entries } = (await list.json()) as { entries: { id: string }[] }
    expect(entries).toHaveLength(1)

    const ids = [entries[0]!.id]
    expect((await post('/waitlist/approve', { id: ids[0] })).status).toBe(401)
    expect((await post('/waitlist/approve', { id: ids[0] }, cookie)).status).toBe(200)
  })

  it('refuses a POST that is not application/json, so another site cannot send one', async () => {
    const { app } = await setup()
    const response = await app(
      new Request(`${API}/waitlist/approve`, {
        method: 'POST',
        headers: { ...HOST, ...cookie, 'content-type': 'text/plain' },
        body: '{"id":"x"}',
      }),
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' })
  })

  it('mounts only the waitlist without a feature', async () => {
    const { get } = await setup()
    expect((await get('/api/admin-kit/waitlist/stats', cookie)).status).toBe(200)
    expect((await get('/api/admin-kit/early-access/list', cookie)).status).toBe(404)
    expect((await get('/api/admin-kit/features/config', cookie)).status).toBe(404)
  })

  it('mounts early access and features for the given keys, without a user directory', async () => {
    const { get, post } = await setup(['beta'])
    expect((await get('/api/admin-kit/early-access/list', cookie)).status).toBe(200)
    const features = await get('/api/admin-kit/features/config', cookie)
    expect(await features.json()).toMatchObject({
      features: [{ key: 'beta', default: false, labs: true }],
    })
    const grant = await post('/features/grant', { key: 'beta', email: 'ada@example.com' }, cookie)
    expect(await grant.json()).toMatchObject({ code: 'USER_LOOKUP_UNAVAILABLE' })
  })
})

describe('up: static files', () => {
  it('serves the panel bundle, the stylesheet and the fonts', async () => {
    const { get } = await setup()
    for (const [path, type, body] of [
      ['/panel.js', 'text/javascript', 'panel()'],
      ['/admin.css', 'text/css', '.ak-a{}'],
      ['/fonts/a.woff2', 'font/woff2', 'font'],
    ] as const) {
      const response = await get(path)
      expect(response.headers.get('content-type'), path).toContain(type)
      expect(await response.text(), path).toBe(body)
    }
  })

  it.each([
    '/fonts/..%2F..%2Fsecret.txt',
    '/fonts/..%2Fadmin.css',
    '/fonts/%2Fetc%2Fhostname',
    '/fonts/%',
    '/fonts/',
    '/fonts/%00',
    '/../secret.txt',
    '/index.html',
  ])('refuses %s', async (path) => {
    const { get } = await setup()
    expect((await get(path, cookie)).status).toBe(404)
  })
})

/** `runUp` with a server that only records what it was asked, and stops at once. */
async function command(
  args: readonly string[],
  options: { env?: Record<string, string>; bun?: boolean; failure?: Error } = {},
) {
  const out: string[] = []
  const errors: string[] = []
  let config: ServerConfig | undefined
  const stop = vi.fn(async () => {})
  const runtime: UpRuntime = {
    isBun: () => options.bun ?? true,
    load: async () => ({
      startServer(asked) {
        if (options.failure) throw options.failure
        config = asked
        return { port: asked.port, stop }
      },
    }),
    stopped: async () => {},
  }
  const io = createIo({
    cwd: '/work',
    env: options.env ?? {},
    write: (text) => out.push(text),
    writeError: (text) => errors.push(text),
  })
  const code = await runUp(['up', ...args], 'usage', io, runtime)
  return { code, out: out.join('\n'), errors: errors.join('\n'), config, stop }
}

describe('up: command', () => {
  it('exits 1 with the Bun hint without Bun, and starts nothing', async () => {
    const { code, errors, config } = await command([], { bun: false })
    expect(code).toBe(1)
    expect(errors).toBe(NEEDS_BUN)
    expect(config).toBeUndefined()
  })

  // `run` asks the real process for Bun. Under `bun test` it would start a server.
  it.skipIf('Bun' in globalThis)('gives `run` the Bun hint under Node', async () => {
    const errors: string[] = []
    expect(await run(['up'], { writeError: (text) => errors.push(text) })).toBe(1)
    expect(errors).toEqual([NEEDS_BUN])
  })

  it('defaults to a local server with a new token and secret, and prints how to use it', async () => {
    const first = await command([])
    const second = await command([])
    expect(first.code).toBe(0)
    expect(first.config).toMatchObject({
      db: '/work/admin-kit.sqlite',
      host: '127.0.0.1',
      port: 4000,
      features: [],
    })
    const { token, secret } = first.config!
    expect(token).toMatch(/^[\w-]{43}$/)
    expect(secret).toMatch(/^[\w-]{43}$/)
    expect(second.config!.token).not.toBe(token)
    expect(first.out).toContain(`http://127.0.0.1:4000/?token=${token}`)
    expect(first.out).toContain("export ADMIN_KIT_URL='http://127.0.0.1:4000'")
    expect(first.out).toContain("export ADMIN_KIT_BASE_PATH='/api/admin-kit'")
    expect(first.out).toContain(`export ADMIN_KIT_TOKEN='${token}'`)
    // Only the link and the export carry it, and the secret is never shown.
    expect(first.out.split(token)).toHaveLength(3)
    expect(first.out).not.toContain(secret)
    expect(first.errors).toBe('')
    expect(first.stop).toHaveBeenCalledOnce()
  })

  it('takes the database, port, features, token and secret', async () => {
    const { config } = await command(
      ['--db', ':memory:', '--port', '0', '--feature', 'a', '--feature', 'b', '--feature', 'a'],
      { env: { ADMIN_KIT_TOKEN: TOKEN, ADMIN_KIT_SECRET: WRONG } },
    )
    expect(config).toMatchObject({
      db: ':memory:',
      port: 0,
      features: ['a', 'b'],
      token: TOKEN,
      secret: WRONG,
    })
  })

  it('checks the Host header only for a loopback address without --allow-remote', async () => {
    expect((await command([])).config!.loopbackOnly).toBe(true)
    expect((await command(['--host', '::1'])).config!.loopbackOnly).toBe(true)
    expect((await command(['--allow-remote'])).config!.loopbackOnly).toBe(false)
    const remote = await command(['--host', '0.0.0.0', '--allow-remote'])
    expect(remote.config!.loopbackOnly).toBe(false)
  })

  it('says when the token comes from the environment', async () => {
    const { errors } = await command([], { env: { ADMIN_KIT_TOKEN: TOKEN } })
    expect(errors).toContain('ADMIN_KIT_TOKEN')
    expect(errors).not.toContain(TOKEN)
  })

  it('needs --allow-remote for another address, and warns about plain HTTP', async () => {
    const refused = await command(['--host', '0.0.0.0'])
    expect(refused.code).toBe(2)
    expect(refused.config).toBeUndefined()

    const allowed = await command(['--host', '0.0.0.0', '--allow-remote'])
    expect(allowed.code).toBe(0)
    expect(allowed.errors).toContain('plain HTTP')
    expect(allowed.out).toContain('http://127.0.0.1:4000/?token=')
  })

  it.each([
    [['--port', 'x']],
    [['--port', '70000']],
    [['--host', '']],
    [['--db', '']],
    [['--feature', '']],
    [['--feature', '  ']],
    [['--feature', 'Beta']],
    [['--feature', 'a'.repeat(101)]],
    [['--feature', 'ok', '--feature', 'not_ok']],
    [Array.from({ length: 101 }, (_, i) => `--feature=f${i}`)],
    [['--token', 'short']],
    [['--token', `${TOKEN};x`]],
    [['--secret', 'short']],
    [['--json']],
    [['extra']],
  ])('exits 2 for %j', async (args) => {
    const { code, config } = await command(args)
    expect(code).toBe(2)
    expect(config).toBeUndefined()
  })

  it('reports a port in use without picking another', async () => {
    const failure = Object.assign(new Error('listen'), { code: 'EADDRINUSE' })
    const { code, errors, out } = await command([], { failure })
    expect(code).toBe(1)
    expect(errors).toContain('port 4000 is already in use')
    expect(out).toBe('')
  })

  it.each([
    ['--token flag', ['--token', TOKEN, TOKEN], {}],
    ['--secret flag', ['--secret', TOKEN, TOKEN], {}],
    ['--secret= flag', [`--secret=${TOKEN}`, TOKEN], {}],
    ['ADMIN_KIT_TOKEN', [TOKEN], { ADMIN_KIT_TOKEN: TOKEN }],
    ['ADMIN_KIT_SECRET', [TOKEN], { ADMIN_KIT_SECRET: TOKEN }],
  ])('keeps the value of the %s out of an argument error', async (_, args, env) => {
    const errors: string[] = []
    const code = await run(['up', ...args], { env, writeError: (text) => errors.push(text) })
    expect(code).toBe(2)
    expect(errors.join('\n')).toContain('[redacted]')
    expect(errors.join('\n')).not.toContain(TOKEN)
  })
})
