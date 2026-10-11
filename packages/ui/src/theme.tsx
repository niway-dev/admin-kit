import * as stylex from '@stylexjs/stylex'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { color, font } from './tokens.stylex'

const styles = stylex.create({
  root: {
    boxSizing: 'border-box',
    color: color.text,
    fontFamily: font.family,
    fontSize: font.md,
    lineHeight: 1.5,
    colorScheme: 'light dark',
    WebkitTextSizeAdjust: '100%',
    textAlign: 'start',
  },
  // Branding is the only runtime styling. It sets two variables on the root,
  // so every primitive picks it up and nothing else changes.
  brand: (accent: string, accentText: string) => ({
    [color.accent]: accent,
    [color.accentText]: accentText,
  }),
})

const SAFE_COLOR =
  /^(#[0-9a-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\([0-9a-z%.,/\s+-]*\))$/i

/** Whether `value` is a plain CSS color the panel is willing to put in a style. */
export function isSafeColor(value: string | undefined): value is string {
  return value !== undefined && SAFE_COLOR.test(value.trim())
}

/** Black or white, whichever reads better on `accent`. Anything but a hex color gets white. */
export function readableOn(accent: string): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(accent.trim())?.[1]
  if (!hex) return '#ffffff'
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((i) => {
    const channel = parseInt(full.slice(i, i + 2), 16) / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.4 ? '#14161a' : '#ffffff'
}

const PortalContext = createContext<HTMLElement | null>(null)

/**
 * Where popups render. Portals go inside the themed root, not `document.body`,
 * so a dialog keeps the branding and the tokens of the panel it belongs to.
 */
export function usePortalContainer() {
  return useContext(PortalContext)
}

export type ThemeRootProps = {
  /** A CSS color. Anything else is ignored. */
  accent?: string
  children: ReactNode
}

export function ThemeRoot({ accent, children }: ThemeRootProps) {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const valid = isSafeColor(accent) ? accent.trim() : null
  return (
    <PortalContext.Provider value={node}>
      <div
        ref={setNode}
        data-admin-kit=""
        {...stylex.props(styles.root, valid ? styles.brand(valid, readableOn(valid)) : null)}
      >
        {children}
      </div>
    </PortalContext.Provider>
  )
}
