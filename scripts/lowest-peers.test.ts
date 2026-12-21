import { describe, expect, it } from 'vitest'
import { lowestOf, lowestPeers } from './lowest-peers'

describe('lowestOf', () => {
  it('takes the floor of caret, tilde, >= and exact ranges', () => {
    expect(lowestOf('^1.7.7')).toBe('1.7.7')
    expect(lowestOf('~19.0.0')).toBe('19.0.0')
    expect(lowestOf('>=2.1.0')).toBe('2.1.0')
    expect(lowestOf('3.4.5')).toBe('3.4.5')
    expect(lowestOf('>=0.44.0 <0.46.0')).toBe('0.44.0')
  })

  it('refuses ranges it cannot read instead of guessing', () => {
    expect(() => lowestOf('^1.0.0 || ^2.0.0')).toThrow(/Unsupported/)
    expect(() => lowestOf('*')).toThrow(/Unsupported/)
    expect(() => lowestOf('<1')).toThrow(/Unsupported/)
  })
})

describe('lowestPeers', () => {
  it('resolves catalog: peers through the catalog', () => {
    expect(
      lowestPeers(
        { react: 'catalog:', 'better-auth': 'catalog:' },
        {
          react: '^19.0.0',
          'better-auth': '^1.7.7',
        },
      ),
    ).toEqual({ react: '19.0.0', 'better-auth': '1.7.7' })
  })

  it('throws when a catalog peer has no catalog entry', () => {
    expect(() => lowestPeers({ react: 'catalog:' }, {})).toThrow(/not in the catalog/)
  })
})
