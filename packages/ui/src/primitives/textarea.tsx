import { Field } from '@base-ui/react/field'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps } from 'react'
import { color, font, radius, space, typeScale } from '../tokens.stylex'
import { useFieldInvalid } from './input'
import { shared } from './shared'

const styles = stylex.create({
  control: {
    boxSizing: 'border-box',
    display: 'block',
    width: '100%',
    margin: 0,
    paddingBlock: 8,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.md,
    backgroundColor: color.surfaceCard,
    color: color.textPrimary,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    lineHeight: 1.4,
    resize: 'vertical',
    '::placeholder': { color: color.textSecondary, opacity: 1 },
    cursor: { default: 'text', ':disabled': 'not-allowed' },
  },
  mono: { fontFamily: font.mono, fontVariantNumeric: 'tabular-nums' },
  disabled: { backgroundColor: color.surfaceSecondary, opacity: 0.4 },
  invalid: {
    borderColor: {
      default: color.danger,
      ':hover': color.danger,
      ':focus-within': color.danger,
    },
    boxShadow: { default: null, ':focus-within': `0 0 0 3px ${color.dangerQuiet}` },
  },
})

/** @experimental */
export type TextareaProps = Omit<ComponentProps<'textarea'>, 'className' | 'style'> & {
  /** Visible rows; defaults to 3. */
  rows?: number
  /** Emails, IDs and keys: Geist Mono with tabular figures. */
  mono?: boolean
}

/**
 * A multiline text field. Wrap it in `FormField` for a label, hint or error.
 *
 * @experimental
 */
export function Textarea({ rows = 3, mono, ...props }: TextareaProps) {
  const invalid = useFieldInvalid()
  return (
    <Field.Control
      {...(props as ComponentProps<typeof Field.Control>)}
      render={
        <textarea
          rows={rows}
          disabled={props.disabled}
          {...stylex.props(
            styles.control,
            shared.transition,
            shared.focusField,
            mono && styles.mono,
            props.disabled && styles.disabled,
            invalid && styles.invalid,
          )}
        />
      }
    />
  )
}
