import { Field } from '@base-ui/react/field'
import { Input as BaseInput } from '@base-ui/react/input'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  input: {
    boxSizing: 'border-box',
    width: '100%',
    minHeight: 36,
    margin: 0,
    paddingBlock: 0,
    paddingInline: space.md,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: { default: color.borderStrong, ':focus-visible': color.accent },
    borderRadius: radius.md,
    backgroundColor: color.surface,
    color: color.text,
    fontFamily: 'inherit',
    fontSize: font.md,
    lineHeight: 1.2,
    outline: { default: 'none', ':focus-visible': `1px solid ${color.accent}` },
    '::placeholder': { color: color.textMuted, opacity: 1 },
    opacity: { default: 1, ':disabled': 0.5 },
  },
  field: { display: 'flex', flexDirection: 'column', gap: space.xs, margin: 0, minWidth: 0 },
  label: { fontSize: font.sm, fontWeight: 500, color: color.text },
  hint: { margin: 0, fontSize: font.xs, color: color.textMuted },
  error: { margin: 0, fontSize: font.xs, color: color.danger },
  hidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    margin: -1,
    padding: 0,
    overflow: 'hidden',
    clip: 'rect(0 0 0 0)',
    whiteSpace: 'nowrap',
    borderWidth: 0,
  },
})

export type InputProps = Omit<ComponentProps<typeof BaseInput>, 'className' | 'style'>

export function Input(props: InputProps) {
  return <BaseInput {...props} {...stylex.props(styles.input)} />
}

export type FieldProps = {
  label: ReactNode
  /** Short help shown under the control. */
  hint?: ReactNode
  /** Shown instead of the hint when set. */
  error?: ReactNode
  name?: string
  children: ReactNode
}

/** A label, a control and its message, wired together for screen readers. */
export function FormField({ label, hint, error, name, children }: FieldProps) {
  return (
    <Field.Root name={name} invalid={error ? true : undefined} {...stylex.props(styles.field)}>
      <Field.Label {...stylex.props(styles.label)}>{label}</Field.Label>
      {children}
      {error ? (
        <Field.Error match {...stylex.props(styles.error)}>
          {error}
        </Field.Error>
      ) : hint ? (
        <Field.Description {...stylex.props(styles.hint)}>{hint}</Field.Description>
      ) : null}
    </Field.Root>
  )
}

/** Text for screen readers only. */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span {...stylex.props(styles.hidden)}>{children}</span>
}
