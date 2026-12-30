import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The built `admin-kit up` under Bun, with `bun:sqlite` and the real files of
// `dist/`. The handler's behaviour is tested in `packages/cli/src/up.test.ts`.

const cli = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'cli.js')

describe('admin-kit up on Bun', () => {
  it('serves a SQLite file and stops cleanly on SIGINT', { timeout: 30_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'admin-kit-up-'))
    const db = join(dir, 'x.sqlite')
    const child = spawn('bun', [cli, 'up', '--db', db, '--port', '0', '--feature', 'beta'], {
      env: { PATH: process.env.PATH },
    })
    try {
      let output = ''
      let errors = ''
      child.stderr.on('data', (chunk) => (errors += String(chunk)))
      const exited = new Promise<number | null>((done) => child.on('close', done))
      await new Promise<void>((done, fail) => {
        child.stdout.on('data', (chunk) => {
          output += String(chunk)
          if (output.includes('Ctrl+C')) done()
        })
        void exited.then((code) => fail(new Error(`up exited ${code}: ${errors}`)))
      })

      const login = /(http:\/\/127\.0\.0\.1:\d+)\/\?token=([\w-]+)/.exec(output)!
      const [url, origin, token] = login as unknown as [string, string, string]
      const signedIn = await fetch(url, { redirect: 'manual' })
      expect(signedIn.status).toBe(303)
      const cookie = signedIn.headers.get('set-cookie')!.split(';')[0]!
      expect(await (await fetch(origin, { headers: { cookie } })).text()).toContain('panel.js')
      for (const path of ['/panel.js', '/admin.css']) {
        expect((await fetch(`${origin}${path}`)).status, path).toBe(200)
      }

      expect(cookie).toContain(`admin_kit_up_${new URL(origin).port}=`)
      // A rebound domain: Bun hands the server the name the browser asked for.
      const rebound = await new Promise<number>((done, fail) => {
        const headers = { host: 'evil.example' }
        request(origin, { headers }, (response) => done(response.statusCode!))
          .on('error', fail)
          .end()
      })
      expect(rebound).toBe(403)

      const api = `${origin}/api/admin-kit`
      const json = { 'content-type': 'application/json' }
      const bearer = { authorization: `Bearer ${token}` }
      await fetch(`${api}/waitlist/join`, {
        method: 'POST',
        headers: json,
        body: JSON.stringify({ email: 'ada@example.com' }),
      })
      const list = async () =>
        (await (await fetch(`${api}/waitlist/list`, { headers: bearer })).json()) as {
          entries: { id: string; status: string }[]
        }
      const [entry] = (await list()).entries
      const approved = await fetch(`${api}/waitlist/approve`, {
        method: 'POST',
        headers: { ...json, ...bearer },
        body: JSON.stringify({ id: entry!.id }),
      })
      expect(approved.status).toBe(200)
      expect((await list()).entries[0]!.status).toBe('approved')

      child.kill('SIGINT')
      expect(await exited).toBe(0)
      // The write-ahead log is folded back. Bun before 1.5 leaves the emptied
      // file behind when a prepared statement is still alive at close().
      expect(existsSync(`${db}-wal`) ? statSync(`${db}-wal`).size : 0).toBe(0)
      // So the database file alone, copied away from its siblings, holds the data.
      const copy = join(dir, 'copy.sqlite')
      copyFileSync(db, copy)
      const query = `
        const { Database } = require('bun:sqlite')
        const db = new Database(process.argv[1])
        console.log(JSON.stringify(db.query('select email, status from waitlistEntry').all()))`
      expect(JSON.parse(execFileSync('bun', ['-e', query, copy], { encoding: 'utf8' }))).toEqual([
        { email: 'ada@example.com', status: 'approved' },
      ])
    } finally {
      child.kill('SIGKILL')
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
