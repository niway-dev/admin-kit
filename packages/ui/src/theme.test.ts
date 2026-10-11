import { describe, expect, it } from 'vitest'
import { isSafeColor, readableOn } from './theme'

describe('isSafeColor', () => {
  it.each(['#4f46e5', '#fff', 'rebeccapurple', 'rgb(79 70 229)', 'oklch(60% 0.2 280 / 0.9)'])(
    'accepts %s',
    (value) => expect(isSafeColor(value)).toBe(true),
  )

  it.each([
    '',
    'red; background: url(//evil)',
    'url(x)',
    'var(--x)',
    'expression(alert(1))',
    undefined,
  ])('rejects %s', (value) => expect(isSafeColor(value)).toBe(false))
})

describe('readableOn', () => {
  it('picks dark text on a light accent and white on a dark one', () => {
    expect(readableOn('#fde047')).toBe('#14161a')
    expect(readableOn('#4f46e5')).toBe('#ffffff')
    expect(readableOn('#fff')).toBe('#14161a')
  })

  it('uses white for a color it cannot measure', () => {
    expect(readableOn('oklch(90% 0.1 100)')).toBe('#ffffff')
  })
})
