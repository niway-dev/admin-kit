import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps } from 'react'
import { color, radius } from '../tokens.stylex'

const styles = stylex.create({
  root: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    width: 18,
    height: 18,
    margin: 0,
    padding: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: {
      default: color.borderStrong,
      '[data-checked]': color.accent,
      '[data-indeterminate]': color.accent,
    },
    borderRadius: radius.sm,
    backgroundColor: {
      default: color.surface,
      '[data-checked]': color.accent,
      '[data-indeterminate]': color.accent,
    },
    color: color.accentText,
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.accent}` },
    outlineOffset: 2,
    opacity: { default: 1, '[data-disabled]': 0.5 },
  },
  mark: { fontSize: 12, lineHeight: 1, fontWeight: 700 },
})

export type CheckboxProps = Omit<ComponentProps<typeof BaseCheckbox.Root>, 'className' | 'style'>

export function Checkbox(props: CheckboxProps) {
  return (
    <BaseCheckbox.Root {...props} {...stylex.props(styles.root)}>
      <BaseCheckbox.Indicator {...stylex.props(styles.mark)}>
        {props.indeterminate ? '–' : '✓'}
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
}
