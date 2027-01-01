import { Button as BaseButton } from '@base-ui/react/button'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps } from 'react'
import { color, radius } from '../tokens.stylex'
import { Icon, type IconSize, type IconSource } from './icon'
import { shared } from './shared'
import { Tooltip, type TooltipProps } from './tooltip'

const styles = stylex.create({
  base: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    margin: 0,
    padding: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: radius.pill,
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.4 },
    transform: { default: null, ':active:not(:disabled)': 'scale(0.98)' },
  },
  sm: {
    width: { default: 34, '@media (pointer: coarse)': 44 },
    height: { default: 34, '@media (pointer: coarse)': 44 },
  },
  md: { width: 40, height: 40 },
  ghost: {
    backgroundColor: {
      default: 'transparent',
      ':hover:not(:disabled)': color.surfaceQuiet,
    },
    color: { default: color.textSecondary, ':hover:not(:disabled)': color.textPrimary },
  },
  secondary: {
    backgroundColor: {
      default: 'transparent',
      ':hover:not(:disabled)': color.surfaceQuiet,
    },
    borderColor: color.borderStrong,
    color: { default: color.textSecondary, ':hover:not(:disabled)': color.textPrimary },
  },
  active: { backgroundColor: color.surfaceQuiet, color: color.textPrimary },
})

const ICON_SIZE: Record<'sm' | 'md', IconSize> = { sm: 16, md: 18 }

/** @experimental */
export type IconButtonProps = Omit<
  ComponentProps<typeof BaseButton>,
  'className' | 'style' | 'children' | 'aria-label'
> & {
  icon: IconSource
  /** The accessible name, and the text of the tooltip. Required: there is no visible text. */
  label: string
  size?: 'sm' | 'md'
  variant?: 'ghost' | 'secondary'
  /** A toggle that is on: exposed as `aria-pressed`. */
  active?: boolean
  tooltipSide?: TooltipProps['side']
  /**
   * Turn the tooltip off where the icon is universally understood and the
   * button sits inside a popup (a close button): an open tooltip would take the
   * first Escape away from the popup. The accessible name stays.
   */
  tooltip?: boolean
}

/**
 * A square button with an icon only. Always labelled, always with a tooltip.
 *
 * @experimental
 */
export function IconButton({
  icon,
  label,
  size = 'md',
  variant = 'ghost',
  active,
  tooltipSide,
  tooltip = true,
  ...props
}: IconButtonProps) {
  const button = (
    <BaseButton
      type="button"
      {...props}
      aria-label={label}
      aria-pressed={active}
      {...stylex.props(
        styles.base,
        shared.transition,
        shared.focusRing,
        styles[size],
        styles[variant],
        active && styles.active,
      )}
    >
      <Icon name={icon} size={ICON_SIZE[size]} />
    </BaseButton>
  )
  if (!tooltip) return button
  return (
    <Tooltip label={label} side={tooltipSide}>
      {button}
    </Tooltip>
  )
}
