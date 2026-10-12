import { describe, expect, it } from 'vitest'
import { isSafeUrl, safeUrl } from './url'

describe('isSafeUrl', () => {
  it.each([
    'https://example.com/logo.svg',
    'http://localhost:3000/x?a=1#b',
    'HTTPS://EXAMPLE.COM',
    '/logo.svg',
    '/admin/back',
    'logo.svg',
    './logo.svg',
    '../logo.svg',
    '?tab=1',
    '#top',
  ])('accepts %s', (value) => expect(isSafeUrl(value)).toBe(true))

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    ' javascript:alert(1)',
    '\u0001javascript:alert(1)',
    '\u0000javascript:alert(1)',
    `javascript${String.fromCharCode(0x2028)}:alert(1)`,
    `${String.fromCharCode(0xa0)}javascript:alert(1)`,
    'jav&#x09;ascript:alert(1)'.replace('&#x09;', '\t'),
    'data:text/html,<script>alert(1)</script>',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.com/x',
    '//evil.example/x',
    '/\\evil.example/x',
    '\\\\evil.example/x',
    'https://exa mple.com',
    '',
  ])('rejects %j', (value) => expect(isSafeUrl(value)).toBe(false))

  it('rejects non-strings', () => {
    expect(isSafeUrl(undefined)).toBe(false)
    expect(isSafeUrl(null)).toBe(false)
    expect(isSafeUrl(42)).toBe(false)
  })
})

describe('safeUrl', () => {
  it('passes safe values through and drops unsafe ones', () => {
    expect(safeUrl('/ok')).toBe('/ok')
    expect(safeUrl('javascript:alert(1)')).toBeUndefined()
    expect(safeUrl(undefined)).toBeUndefined()
  })
})
