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

  it('exits 1 on an unknown command', async () => {
    const out: string[] = []
    expect(await run(['nope'], { write: (t) => void out.push(t) })).toBe(1)
    expect(out[0]).toContain('Unknown command: nope')
  })

  it('exits 1 on an unknown option', async () => {
    const out: string[] = []
    expect(await run(['init', '--bogus'], { write: (t) => void out.push(t) })).toBe(1)
    expect(out[0]).toContain('--bogus')
  })
})
