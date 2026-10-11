import { describe, expect, it } from 'vitest'
import { run, USAGE } from './index'

describe('cli run', () => {
  it('prints usage and exits 0 without arguments', () => {
    const out: string[] = []
    expect(run([], (t) => out.push(t))).toBe(0)
    expect(out).toEqual([USAGE])
  })

  it('exits 1 on an unknown command', () => {
    const out: string[] = []
    expect(run(['nope'], (t) => out.push(t))).toBe(1)
    expect(out[0]).toContain('Unknown command: nope')
  })
})
