import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, typeScale } from '../tokens.stylex'
import { Icon } from './icon'
import { shared } from './shared'

const styles = stylex.create({
  root: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    verticalAlign: 'middle',
    flexShrink: 0,
    width: 20,
    height: 20,
    margin: 0,
    padding: 0,
    borderWidth: 1.5,
    borderStyle: 'solid',
    borderColor: {
      default: color.textTertiary,
      '[data-checked]': color.accent,
      '[data-indeterminate]': color.accent,
    },
    borderRadius: radius.xs,
    backgroundColor: {
      default: color.surfaceCard,
      '[data-checked]': color.accent,
      '[data-indeterminate]': color.accent,
    },
    color: color.accentText,
    cursor: { default: 'pointer', '[data-disabled]': 'not-allowed' },
    opacity: { default: 1, '[data-disabled]': 0.4 },
  },
  indicator: { display: 'inline-flex' },
  row: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
    fontFamily: font.core,
    cursor: 'pointer',
  },
  text: { display: 'flex', flexDirection: 'column', gap: 2 },
  label: { fontSize: typeScale.bodySmSize, lineHeight: 1.2, color: color.textPrimary },
  description: {
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.textSecondary,
  },
  nudge: { marginBlockStart: 1 },
})

/** @experimental */
export type CheckboxProps = Omit<
  ComponentProps<typeof BaseCheckbox.Root>,
  'className' | 'style'
> & {
  /** A visible label. Without one, give the checkbox an `aria-label`. */
  label?: ReactNode
  description?: ReactNode
}

/** @experimental */
export function Checkbox({ label, description, ...props }: CheckboxProps) {
  const box = (
    <BaseCheckbox.Root
      {...props}
      {...stylex.props(
        styles.root,
        shared.transition,
        shared.focusRing,
        label ? styles.nudge : null,
      )}
    >
      <BaseCheckbox.Indicator {...stylex.props(styles.indicator)}>
        <Icon name={props.indeterminate ? 'minus' : 'check'} size={14} strokeWidth={3} />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
  if (!label) return box
  return (
    <label {...stylex.props(styles.row)}>
      {box}
      <span {...stylex.props(styles.text)}>
        <span {...stylex.props(styles.label)}>{label}</span>
        {description ? <span {...stylex.props(styles.description)}>{description}</span> : null}
      </span>
    </label>
  )
}
