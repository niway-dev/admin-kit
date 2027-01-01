import { Menu as BaseMenu } from '@base-ui/react/menu'
import * as stylex from '@stylexjs/stylex'
import type { KeyboardEvent, SyntheticEvent } from 'react'
import { usePortalContainer } from '../theme'
import { color, font, layer, motion, radius, space, typeScale } from '../tokens.stylex'
import { Icon, type IconSource } from './icon'
import { IconButton } from './icon-button'
import { shared } from './shared'

const styles = stylex.create({
  positioner: { zIndex: layer.popover },
  popup: {
    boxSizing: 'border-box',
    minWidth: 180,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'min(260px, var(--available-height))',
    overflowY: 'auto',
    padding: 5,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: 14,
    color: color.textPrimary,
    boxShadow: color.shadowLg,
    outline: 'none',
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transitionProperty: 'opacity',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  item: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    minHeight: { default: 36, '@media (pointer: coarse)': 44 },
    paddingInline: 10,
    borderRadius: radius.sm,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    cursor: { default: 'pointer', '[data-disabled]': 'not-allowed' },
    opacity: { default: 1, '[data-disabled]': 0.4 },
    userSelect: 'none',
    outline: 'none',
    backgroundColor: { default: 'transparent', '[data-highlighted]': color.surfaceQuiet },
  },
  danger: { color: color.dangerText },
})

/** @experimental */
export type ActionMenuItem = {
  id: string
  label: string
  icon?: IconSource
  tone?: 'default' | 'danger'
  disabled?: boolean
  onSelect: () => void
}

/** @experimental */
export type ActionMenuProps = {
  /** The accessible name of the button that opens the menu. */
  label: string
  icon?: IconSource
  items: readonly ActionMenuItem[]
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end'
  disabled?: boolean
}

// A menu usually sits inside something clickable. React bubbles events by its
// own tree, portal included, so clicks and activation keys (`Enter`, Space)
// from the menu must not reach that parent. `Escape` is left alone so dismissal
// still works.
const stopClick = (event: SyntheticEvent) => event.stopPropagation()
const stopActivateKey = (event: KeyboardEvent) => {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
}

/**
 * An icon button that opens a menu of actions, e.g. for one row or a header.
 * Safe inside a clickable row: its clicks and activation keys do not reach the row.
 *
 * @experimental
 */
export function ActionMenu({
  label,
  icon = 'ellipsis',
  items,
  align = 'end',
  disabled,
}: ActionMenuProps) {
  const container = usePortalContainer()
  return (
    <BaseMenu.Root disabled={disabled}>
      <BaseMenu.Trigger
        disabled={disabled}
        onClick={stopClick}
        onKeyDown={stopActivateKey}
        render={<IconButton icon={icon} label={label} size="sm" tooltip={false} />}
      />
      <BaseMenu.Portal container={container} onClick={stopClick} onKeyDown={stopActivateKey}>
        <BaseMenu.Positioner align={align} sideOffset={4} {...stylex.props(styles.positioner)}>
          <BaseMenu.Popup {...stylex.props(styles.popup, shared.glassOverlay)}>
            {items.map((item) => (
              <BaseMenu.Item
                key={item.id}
                disabled={item.disabled}
                label={item.label}
                onClick={() => item.onSelect()}
                {...stylex.props(styles.item, item.tone === 'danger' && styles.danger)}
              >
                {item.icon ? <Icon name={item.icon} size={16} /> : null}
                {item.label}
              </BaseMenu.Item>
            ))}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}
