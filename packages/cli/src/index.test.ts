import { describe, expect, it } from 'vitest'
import { run, USAGE } from './index'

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

  it('exits 2 on an unknown option', async () => {
    const out: string[] = []
    expect(await run(['init', '--bogus'], { writeError: (t) => void out.push(t) })).toBe(2)
    expect(out[0]).toContain('--bogus')
  })
})
