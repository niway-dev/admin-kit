import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import * as stylex from '@stylexjs/stylex'
import type { ReactNode } from 'react'
import { color, font, space } from '../tokens.stylex'

const styles = stylex.create({
  list: {
    display: 'flex',
    gap: space.xs,
    overflowX: 'auto',
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.border,
  },
  tab: {
    boxSizing: 'border-box',
    margin: 0,
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderWidth: 0,
    borderBottomWidth: 2,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderBottomColor: { default: 'transparent', '[data-active]': color.accent },
    marginBottom: -1,
    backgroundColor: 'transparent',
    color: { default: color.textMuted, ':hover': color.text, '[data-active]': color.text },
    fontFamily: 'inherit',
    fontSize: font.md,
    fontWeight: 500,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.accent}` },
    outlineOffset: -2,
  },
  panel: { outline: 'none' },
})

export type TabItem = { value: string; label: ReactNode }

/**
 * Tabs. Give `children` to render panels with `TabPanel`; leave it out when the
 * tabs only drive a filter and the content lives elsewhere.
 */
export function Tabs({
  value,
  onValueChange,
  items,
  'aria-label': ariaLabel,
  children,
}: {
  value: string
  onValueChange: (value: string) => void
  items: readonly TabItem[]
  'aria-label'?: string
  children?: ReactNode
}) {
  return (
    <BaseTabs.Root value={value} onValueChange={(next) => onValueChange(String(next))}>
      <BaseTabs.List aria-label={ariaLabel} {...stylex.props(styles.list)}>
        {items.map((item) => (
          <BaseTabs.Tab key={item.value} value={item.value} {...stylex.props(styles.tab)}>
            {item.label}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {children}
    </BaseTabs.Root>
  )
}

export function TabPanel({ value, children }: { value: string; children: ReactNode }) {
  return (
    <BaseTabs.Panel value={value} {...stylex.props(styles.panel)}>
      {children}
    </BaseTabs.Panel>
  )
}
