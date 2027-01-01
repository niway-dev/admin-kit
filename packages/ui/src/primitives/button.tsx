import { Button as BaseButton } from '@base-ui/react/button'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps } from 'react'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconSize, type IconSource } from './icon'
import { shared } from './shared'

const styles = stylex.create({
  base: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    margin: 0,
    paddingBlock: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: radius.md,
    fontFamily: font.core,
    fontWeight: weight.medium,
    letterSpacing: '-0.004em',
    lineHeight: 1,
    whiteSpace: 'nowrap',
    textDecoration: 'none',
    userSelect: 'none',
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.4 },
    transform: { default: null, ':active:not(:disabled)': 'scale(0.98)' },
  },
  md: {
    height: 34,
    paddingInline: 14,
    gap: 7,
    fontSize: typeScale.bodySmSize,
  },
  sm: {
    height: 28,
    paddingInline: 10,
    gap: space.s3,
    fontSize: typeScale.captionSize,
  },
  fullWidth: { width: '100%' },
  primary: {
    backgroundColor: {
      default: color.accent,
      ':hover:not(:disabled)': color.accentHover,
    },
    color: color.accentText,
  },
  secondary: {
    backgroundColor: {
      default: color.surfaceCard,
      ':hover:not(:disabled)': color.surfaceQuiet,
    },
    borderColor: color.borderSubtle,
    color: color.textPrimary,
  },
  ghost: {
    backgroundColor: {
      default: 'transparent',
      ':hover:not(:disabled)': color.surfaceQuiet,
    },
    color: color.textPrimary,
  },
  danger: {
    backgroundColor: {
      default: color.dangerSolid,
      ':hover:not(:disabled)': color.dangerSolidHover,
    },
    color: color.dangerSolidText,
  },
})

const ICON_SIZE: Record<'sm' | 'md', IconSize> = { sm: 14, md: 16 }

/** @experimental */
export type ButtonProps = Omit<ComponentProps<typeof BaseButton>, 'className' | 'style'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
  /** An icon name or a Lucide component, before the label. */
  iconLeft?: IconSource
  /** After the label. */
  iconRight?: IconSource
  /** Shows a spinner in place of the left icon and disables the button. */
  loading?: boolean
  fullWidth?: boolean
}

/** @experimental */
export function Button({
  variant = 'secondary',
  size = 'md',
  iconLeft,
  iconRight,
  loading,
  fullWidth,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const iconSize = ICON_SIZE[size]
  return (
    <BaseButton
      type="button"
      {...props}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...stylex.props(
        styles.base,
        shared.transition,
        shared.focusRing,
        styles[size],
        styles[variant],
        fullWidth && styles.fullWidth,
      )}
    >
      {loading ? (
        <Icon name="loader-circle" size={iconSize} spin />
      ) : iconLeft ? (
        <Icon name={iconLeft} size={iconSize} />
      ) : null}
      {children}
      {iconRight ? <Icon name={iconRight} size={iconSize} /> : null}
    </BaseButton>
  )
}
