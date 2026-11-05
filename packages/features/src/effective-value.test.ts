import { describe, expect, it } from 'vitest'
import { FEATURE_MODES } from './model'
import { effectiveValue } from './service'

type Combo = {
  mode: (typeof FEATURE_MODES)[number]
  grant: boolean
  optIn: boolean
  labs: boolean
  optInAllowed: boolean
  default: boolean
}

const bools = [false, true] as const
const combos: Combo[] = FEATURE_MODES.flatMap((mode) =>
  bools.flatMap((grant) =>
    bools.flatMap((optIn) =>
      bools.flatMap((labs) =>
        bools.flatMap((optInAllowed) =>
          bools.map((def) => ({ mode, grant, optIn, labs, optInAllowed, default: def })),
        ),
      ),
    ),
  ),
)

/** ADR 0702, written as the four steps in order, independent of the implementation. */
function expected(c: Combo): boolean {
  if (c.mode === 'on') return true // step 1
  if (c.mode === 'off') return false // step 1, the kill switch
  if (c.grant) return true // step 2
  if (c.labs && c.optInAllowed && c.optIn) return true // step 3
  return c.default // step 4
}

const run = (c: Combo) =>
  effectiveValue({
    registryEntry: { default: c.default, labs: c.labs },
    state: { mode: c.mode, optInAllowed: c.optInAllowed },
    grant: c.grant,
    optIn: c.optIn,
  })

describe('effectiveValue (ADR 0702)', () => {
  it('covers every combination of mode, grant, opt-in, labs, optInAllowed and default', () => {
    expect(combos).toHaveLength(96)
    for (const c of combos) expect(run(c), JSON.stringify(c)).toBe(expected(c))
  })

  it('lets the kill switch beat a grant and an opt-in', () => {
    const base = { default: true, labs: true }
    const off = { mode: 'off', optInAllowed: true } as const
    expect(effectiveValue({ registryEntry: base, state: off, grant: true, optIn: true })).toBe(
      false,
    )
  })

  it('lets a grant win over a default of false, and opt-in only while allowed', () => {
    const entry = { default: false, labs: true }
    const targeted = { mode: 'targeted', optInAllowed: true } as const
    expect(
      effectiveValue({ registryEntry: entry, state: targeted, grant: true, optIn: false }),
    ).toBe(true)
    expect(
      effectiveValue({ registryEntry: entry, state: targeted, grant: false, optIn: true }),
    ).toBe(true)
    expect(
      effectiveValue({
        registryEntry: entry,
        state: { mode: 'targeted', optInAllowed: false },
        grant: false,
        optIn: true,
      }),
    ).toBe(false)
  })

  it('treats a key with no stored state as targeted with opt-in not allowed', () => {
    const entry = { default: false, labs: true }
    expect(effectiveValue({ registryEntry: entry, state: null, grant: false, optIn: true })).toBe(
      false,
    )
    expect(effectiveValue({ registryEntry: entry, state: null, grant: true, optIn: false })).toBe(
      true,
    )
    expect(
      effectiveValue({ registryEntry: { default: true }, state: null, grant: false, optIn: false }),
    ).toBe(true)
  })
})
