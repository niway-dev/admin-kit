import { Switch as BaseSwitch } from '@base-ui/react/switch'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, motion, radius, typeScale } from '../tokens.stylex'
import { shared } from './shared'

const styles = stylex.create({
  row: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    fontFamily: font.core,
    cursor: 'pointer',
  },
  rowDisabled: { cursor: 'not-allowed', opacity: 0.45 },
  root: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    verticalAlign: 'middle',
    flexShrink: 0,
    margin: 0,
    padding: 3,
    borderWidth: 0,
    borderRadius: radius.pill,
    backgroundColor: { default: color.track, '[data-checked]': color.accent },
    cursor: 'inherit',
    transitionProperty: 'background-color, box-shadow',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  md: { width: 46, height: 28 },
  sm: { width: 36, height: 22 },
  thumb: {
    display: 'block',
    borderRadius: radius.pill,
    backgroundColor: { default: '#ffffff', '[data-checked]': color.accentText },
    boxShadow: color.shadowSm,
    transitionProperty: 'transform, background-color',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  thumbMd: {
    width: 22,
    height: 22,
    transform: { default: 'translateX(0)', '[data-checked]': 'translateX(18px)' },
  },
  thumbSm: {
    width: 16,
    height: 16,
    transform: { default: 'translateX(0)', '[data-checked]': 'translateX(14px)' },
  },
  text: { display: 'flex', flexDirection: 'column', gap: 2 },
  label: { fontSize: typeScale.bodySmSize, lineHeight: 1.4, color: color.textPrimary },
  description: {
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.textSecondary,
  },
})

/** @experimental */
export type SwitchProps = Omit<ComponentProps<typeof BaseSwitch.Root>, 'className' | 'style'> & {
  /** A visible label. Without one, give the switch an `aria-label`. */
  label?: ReactNode
  description?: ReactNode
  size?: 'sm' | 'md'
}

/**
 * A setting that takes effect the moment it flips: no Save button follows it.
 *
 * @experimental
 */
export function Switch({ label, description, size = 'md', ...props }: SwitchProps) {
  const control = (
    <BaseSwitch.Root {...props} {...stylex.props(styles.root, shared.focusRing, styles[size])}>
      <BaseSwitch.Thumb
        {...stylex.props(styles.thumb, size === 'sm' ? styles.thumbSm : styles.thumbMd)}
      />
    </BaseSwitch.Root>
  )
  if (!label && !description) return control
  return (
    <label {...stylex.props(styles.row, props.disabled && styles.rowDisabled)}>
      {control}
      <span {...stylex.props(styles.text)}>
        {label ? <span {...stylex.props(styles.label)}>{label}</span> : null}
        {description ? <span {...stylex.props(styles.description)}>{description}</span> : null}
      </span>
    </label>
  )
}
