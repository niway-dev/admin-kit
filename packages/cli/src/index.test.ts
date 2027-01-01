import { afterEach, describe, expect, it } from 'vitest'
import { run, USAGE } from './index'
import { cleanupTempDirs, tanstackDrizzleApp, writeFiles } from './test-app'

afterEach(cleanupTempDirs)

describe('cli run', () => {
  it('prints usage and exits 0 without arguments', async () => {
    const out: string[] = []
    expect(await run([], { write: (t) => void out.push(t) })).toBe(0)
    expect(out).toEqual([USAGE])
  })

  it('prints usage for --help', async () => {
    const out: string[] = []
    expect(await run(['add', '--help'], { write: (t) => void out.push(t) })).toBe(0)
    expect(out[0]).toContain('Usage: admin-kit')
  })

  it('exits 2 on an unknown command', async () => {
    const out: string[] = []
    expect(await run(['nope'], { writeError: (t) => void out.push(t) })).toBe(2)
    expect(out[0]).toContain('Unknown command: nope')
  })

  it('writes a missing or unknown add-on to stderr', async () => {
    for (const argv of [['add'], ['add', 'nope']]) {
      const out: string[] = []
      const err: string[] = []
      const io = {
        write: (t: string) => void out.push(t),
        writeError: (t: string) => void err.push(t),
      }
      expect(await run(argv, io), argv.join(' ')).toBe(2)
      expect(out).toEqual([])
      expect(err).toEqual([expect.stringContaining('Usage: admin-kit add')])
    }
  })

  it('writes a setup failure to stderr', async () => {
    const root = tanstackDrizzleApp()
    writeFiles(root, { 'admin-kit.json': JSON.stringify({ srcDir: '../outside' }) })
    const out: string[] = []
    const err: string[] = []
    const code = await run(['add', 'waitlist', '--cwd', root], {
      write: (t) => void out.push(t),
      writeError: (t) => void err.push(t),
    })
    expect(code).toBe(1)
    expect(out).toEqual([])
    expect(err).toEqual([expect.stringMatching(/^admin-kit: /)])
  })

  it('exits 2 on an unknown option', async () => {
    const out: string[] = []
    expect(await run(['init', '--bogus'], { writeError: (t) => void out.push(t) })).toBe(2)
    expect(out[0]).toContain('--bogus')
  })
})
