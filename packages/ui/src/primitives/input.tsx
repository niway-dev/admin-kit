import { Field } from '@base-ui/react/field'
import { Input as BaseInput } from '@base-ui/react/input'
import * as stylex from '@stylexjs/stylex'
import { createContext, useContext, type ComponentProps, type ReactNode } from 'react'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconSource } from './icon'
import { shared } from './shared'

const styles = stylex.create({
  box: {
    boxSizing: 'border-box',
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    width: '100%',
    minWidth: 0,
    paddingInline: 14,
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.md,
    color: color.textPrimary,
  },
  md: { height: 42 },
  sm: { height: 36, paddingInline: 12 },
  disabled: { backgroundColor: color.surfaceSecondary, opacity: 0.4, backdropFilter: 'none' },
  invalid: {
    borderColor: {
      default: color.danger,
      ':hover': color.danger,
      ':focus-within': color.danger,
    },
    boxShadow: { default: null, ':focus-within': `0 0 0 3px ${color.dangerQuiet}` },
  },
  input: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    height: '100%',
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderStyle: 'solid',
    borderColor: 'transparent',
    outline: 'none',
    backgroundColor: 'transparent',
    color: 'inherit',
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    lineHeight: 1.2,
    '::placeholder': { color: color.textSecondary, opacity: 1 },
    cursor: { default: 'text', ':disabled': 'not-allowed' },
  },
  inputSm: { fontSize: typeScale.captionSize },
  mono: { fontFamily: font.mono, fontVariantNumeric: 'tabular-nums' },
  adornment: {
    display: 'inline-flex',
    flexShrink: 0,
    color: color.textTertiary,
    fontSize: typeScale.captionSize,
  },
  field: { display: 'flex', flexDirection: 'column', gap: space.s3, margin: 0, minWidth: 0 },
  label: {
    fontSize: typeScale.captionSize,
    fontWeight: weight.medium,
    lineHeight: typeScale.captionLine,
    color: color.textPrimary,
  },
  hint: {
    margin: 0,
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.textSecondary,
  },
  error: {
    margin: 0,
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.dangerText,
  },
})

/** Lets an `Input` or `Select` inside a `FormField` know the field has an error. */
const InvalidContext = createContext(false)

export function useFieldInvalid() {
  return useContext(InvalidContext)
}

/** @experimental */
export type InputProps = Omit<ComponentProps<typeof BaseInput>, 'className' | 'style' | 'size'> & {
  size?: 'sm' | 'md'
  /** An icon name or a Lucide component, inside the field before the text. */
  iconLeft?: IconSource
  /** Text or an element after the value, e.g. a unit. */
  suffix?: ReactNode
  /** Emails, IDs and keys: Geist Mono with tabular figures. */
  mono?: boolean
  /** Marks the control as failing, in red. Set for you by `error` and by `FormField`. */
  invalid?: boolean
  /** A visible label. Leave it out when a `FormField` or an `aria-label` names the control. */
  label?: ReactNode
  hint?: ReactNode
  /** Shown instead of the hint, and turns the control red. */
  error?: ReactNode
}

/** @experimental */
export function Input({
  size = 'md',
  iconLeft,
  suffix,
  mono,
  invalid,
  label,
  hint,
  error,
  disabled,
  ...props
}: InputProps) {
  const inherited = useFieldInvalid()
  const failing = invalid ?? (inherited || Boolean(error))
  const control = (
    <div
      {...stylex.props(
        styles.box,
        shared.transition,
        shared.focusField,
        shared.glassCard,
        styles[size],
        failing && styles.invalid,
        disabled && styles.disabled,
      )}
    >
      {iconLeft ? (
        <span {...stylex.props(styles.adornment)}>
          <Icon name={iconLeft} size={16} />
        </span>
      ) : null}
      <BaseInput
        {...props}
        disabled={disabled}
        aria-invalid={failing || undefined}
        {...stylex.props(styles.input, size === 'sm' && styles.inputSm, mono && styles.mono)}
      />
      {suffix ? <span {...stylex.props(styles.adornment)}>{suffix}</span> : null}
    </div>
  )
  if (!label && !hint && !error) return control
  return (
    <FormField label={label} hint={hint} error={error} name={props.name}>
      {control}
    </FormField>
  )
}

/** @experimental */
export type FieldProps = {
  label?: ReactNode
  /** Short help shown under the control. */
  hint?: ReactNode
  /** Shown instead of the hint when set. */
  error?: ReactNode
  name?: string
  children: ReactNode
}

/**
 * A label, a control and its message, wired together for screen readers.
 *
 * @experimental
 */
export function FormField({ label, hint, error, name, children }: FieldProps) {
  return (
    <InvalidContext.Provider value={Boolean(error)}>
      <Field.Root name={name} invalid={error ? true : undefined} {...stylex.props(styles.field)}>
        {label ? <Field.Label {...stylex.props(styles.label)}>{label}</Field.Label> : null}
        {children}
        {error ? (
          <Field.Error match {...stylex.props(styles.error)}>
            {error}
          </Field.Error>
        ) : hint ? (
          <Field.Description {...stylex.props(styles.hint)}>{hint}</Field.Description>
        ) : null}
      </Field.Root>
    </InvalidContext.Provider>
  )
}

/**
 * Text for screen readers only.
 *
 * @experimental
 */
export function VisuallyHidden({ children }: { children: ReactNode }) {
  return <span {...stylex.props(shared.hidden)}>{children}</span>
}
