import { Tabs as BaseTabs } from '@base-ui/react/tabs'
import * as stylex from '@stylexjs/stylex'
import type { ReactNode } from 'react'
import { color, font, motion, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconSource } from './icon'
import { shared } from './shared'

const styles = stylex.create({
  list: {
    display: 'flex',
    flexWrap: 'wrap',
    columnGap: 20,
    rowGap: 4,
  },
  tab: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    minHeight: 40,
    margin: 0,
    paddingBlock: 0,
    paddingInline: 2,
    borderWidth: 0,
    borderBottomWidth: 2,
    borderStyle: 'solid',
    borderColor: 'transparent',
    // The selected tab is marked in the text color, not the accent.
    borderBottomColor: { default: 'transparent', '[data-active]': color.textPrimary },
    backgroundColor: 'transparent',
    color: {
      default: color.textSecondary,
      ':hover': color.textPrimary,
      '[data-active]': color.textPrimary,
    },
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    fontWeight: { default: weight.regular, '[data-active]': weight.semibold },
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transitionProperty: 'color, border-color, box-shadow',
    transitionDuration: motion.fast,
    transitionTimingFunction: motion.easeOut,
    borderRadius: 0,
  },
  count: {
    fontSize: typeScale.captionSize,
    fontWeight: weight.regular,
    fontVariantNumeric: 'tabular-nums',
    color: color.textSecondary,
  },
  panel: { outline: 'none' },
  spacedPanel: { paddingBlockStart: space.xl },
})

/** @experimental */
export type TabItem<Value extends string = string> = {
  value: Value
  label: ReactNode
  /** A number shown after the label, e.g. how many rows the tab holds. */
  count?: number | string
  icon?: IconSource
}

/** @experimental */
export type TabsProps<Value extends string = string> = {
  value: Value
  onValueChange: (value: NoInfer<Value>) => void
  items: readonly TabItem<Value>[]
  'aria-label'?: string
  children?: ReactNode
}

/**
 * Tabs. Arrow keys move between them, Home and End jump to the ends. Give
 * `children` to render panels with `TabPanel`; leave it out when the tabs only
 * drive a filter and the content lives elsewhere.
 *
 * @experimental
 */
export function Tabs<Value extends string>({
  value,
  onValueChange,
  items,
  'aria-label': ariaLabel,
  children,
}: TabsProps<Value>) {
  return (
    <BaseTabs.Root value={value} onValueChange={(next) => onValueChange(String(next) as Value)}>
      <BaseTabs.List aria-label={ariaLabel} {...stylex.props(styles.list)}>
        {items.map((item) => (
          <BaseTabs.Tab
            key={item.value}
            value={item.value}
            {...stylex.props(styles.tab, shared.focusRing)}
          >
            {item.icon ? <Icon name={item.icon} size={16} /> : null}
            {item.label}
            {item.count !== undefined ? (
              <span {...stylex.props(styles.count)}>{item.count}</span>
            ) : null}
          </BaseTabs.Tab>
        ))}
      </BaseTabs.List>
      {children}
    </BaseTabs.Root>
  )
}

/** @experimental */
export function TabPanel({
  value,
  spaced,
  keepMounted,
  children,
}: {
  value: string
  /** Space between the tabs and the content, for a panel with no frame of its own. */
  spaced?: boolean
  /** Keeps the content, and its state, while another tab is selected. */
  keepMounted?: boolean
  children: ReactNode
}) {
  return (
    <BaseTabs.Panel
      value={value}
      keepMounted={keepMounted}
      {...stylex.props(styles.panel, spaced && styles.spacedPanel)}
    >
      {children}
    </BaseTabs.Panel>
  )
}
