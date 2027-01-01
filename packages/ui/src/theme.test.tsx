// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { deriveAccent, isSafeColor, readableOn, ThemeRoot, usePortalContainer } from './theme'

afterEach(cleanup)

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
    expect(readableOn('#fde047')).toBe('#111111')
    expect(readableOn('#6c2bff')).toBe('#ffffff')
    expect(readableOn('#4f46e5')).toBe('#ffffff')
    expect(readableOn('#fff')).toBe('#111111')
  })

  it('uses white for a color it cannot measure', () => {
    expect(readableOn('oklch(90% 0.1 100)')).toBe('#ffffff')
  })
})

describe('deriveAccent', () => {
  it('derives the hover, tint, link color and ring from the one accent', () => {
    const derived = deriveAccent('#f97316')
    expect(derived.accent).toBe('#f97316')
    expect(derived.accentHover).toMatch(
      /^color-mix\(in oklch, var\(--[\w-]+\) 86%, var\(--[\w-]+\)\)$/,
    )
    expect(derived.accentQuiet).toMatch(
      /^color-mix\(in oklch, var\(--[\w-]+\) var\(--[\w-]+\), var\(--[\w-]+\)\)$/,
    )
    expect(derived.textAccent).toContain('72%')
    expect(derived.focusRing).toContain('30%, transparent')
  })

  it('swaps an accent too dark to see in the dark scheme, and only there', () => {
    const near = deriveAccent('#111111')
    expect(near.accent).toContain('#f4f4f4')
    expect(near.accent).toContain('#111111')
    expect(near.accentText).toContain('#ffffff')
    expect(near.accentText).toContain('#111111')
    expect(deriveAccent('#6c2bff').accent).toBe('#6c2bff')
  })
})

function Probe() {
  const container = usePortalContainer()
  return <span data-testid="probe">{container?.getAttribute('data-theme')}</span>
}

describe('ThemeRoot', () => {
  it('follows the system by default', () => {
    const { container } = render(<ThemeRoot>x</ThemeRoot>)
    const root = container.querySelector('[data-admin-kit]')!
    expect(root.getAttribute('data-theme')).toBe('system')
  })

  it.each(['light', 'dark'] as const)('forces the %s scheme on its own root', (theme) => {
    const { container } = render(<ThemeRoot theme={theme}>x</ThemeRoot>)
    const root = container.querySelector('[data-admin-kit]')!
    expect(root.getAttribute('data-theme')).toBe(theme)
    const system = render(<ThemeRoot>x</ThemeRoot>).container.querySelector('[data-admin-kit]')!
    // A forced scheme adds the class that redefines the tokens; system does not.
    expect(root.className.split(' ').length).toBeGreaterThan(system.className.split(' ').length)
  })

  it('never touches the host document', () => {
    const html = document.documentElement
    // Under `isolate: false` earlier test files used this document, and a dialog's
    // scroll lock can leave a `style` behind: start from a clean one.
    html.removeAttribute('style')
    document.body.removeAttribute('style')
    const before = html.outerHTML
    render(
      <ThemeRoot theme="dark" accent="#f97316">
        x
      </ThemeRoot>,
    )
    expect(html.getAttribute('data-theme')).toBeNull()
    expect(html.getAttribute('class')).toBeNull()
    expect(html.getAttribute('style')).toBeNull()
    expect(document.body.getAttribute('style')).toBeNull()
    expect(html.outerHTML.replace(/<body[\s\S]*<\/body>/, '')).toBe(
      before.replace(/<body[\s\S]*<\/body>/, ''),
    )
  })

  it('sets the accent on its root as inline variables, and ignores an unsafe color', () => {
    const { container, rerender } = render(<ThemeRoot accent="#f97316">x</ThemeRoot>)
    const root = container.querySelector<HTMLElement>('[data-admin-kit]')!
    expect(root.getAttribute('style')).toContain('#f97316')
    rerender(<ThemeRoot accent="red; background: url(//evil)">x</ThemeRoot>)
    expect(root.getAttribute('style') ?? '').not.toContain('evil')
    expect(root.getAttribute('style') ?? '').not.toContain('#f97316')
  })

  it('keeps surfaces solid by default and switches them to glass when asked', () => {
    const solid = render(<ThemeRoot>x</ThemeRoot>).container.querySelector('[data-admin-kit]')!
    const glass = render(<ThemeRoot surface="glass">x</ThemeRoot>).container.querySelector(
      '[data-admin-kit]',
    )!
    expect(solid.className).not.toBe(glass.className)
  })

  it.each([
    ['light', 'dark'],
    ['dark', 'light'],
  ] as const)('applies the %s scheme and the surface theme on the same element', (theme, other) => {
    const classes = (scheme: 'light' | 'dark', surface?: 'glass') =>
      render(
        <ThemeRoot theme={scheme} surface={surface}>
          x
        </ThemeRoot>,
      )
        .container.querySelector('[data-admin-kit]')!
        .className.split(' ')
    const solid = classes(theme)
    const schemeClasses = solid.filter((name) => !classes(other).includes(name))
    const glass = classes(theme, 'glass')
    expect(schemeClasses).not.toHaveLength(0)
    expect(glass).toEqual(expect.arrayContaining(schemeClasses))
    expect(glass).not.toEqual(solid)
  })

  it('gives popups the root to render into', () => {
    render(
      <ThemeRoot theme="dark">
        <Probe />
      </ThemeRoot>,
    )
    expect(screen.getByTestId('probe').textContent).toBe('dark')
  })
})
