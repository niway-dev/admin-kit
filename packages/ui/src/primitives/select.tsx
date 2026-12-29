import { Select as BaseSelect } from '@base-ui/react/select'
import * as stylex from '@stylexjs/stylex'
import { usePortalContainer } from '../theme'
import { color, font, layer, motion, radius, space, typeScale } from '../tokens.stylex'
import { Icon } from './icon'
import { useFieldInvalid } from './input'
import { shared } from './shared'

const styles = stylex.create({
  trigger: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    width: '100%',
    minWidth: 120,
    margin: 0,
    paddingBlock: 0,
    paddingInline: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.md,
    backgroundColor: color.surfaceCard,
    color: color.textPrimary,
    fontFamily: font.core,
    lineHeight: 1.2,
    textAlign: 'start',
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.4 },
  },
  md: { height: 36, fontSize: typeScale.bodySmSize },
  sm: { height: 30, fontSize: typeScale.captionSize },
  focus: {
    outline: { default: 'none', ':focus-visible': '2px solid transparent' },
    borderColor: {
      default: color.borderSubtle,
      ':hover:not(:disabled)': color.borderStrong,
      ':focus-visible': color.borderAccent,
    },
    boxShadow: { default: null, ':focus-visible': color.focusRing },
  },
  invalid: { borderColor: { default: color.danger, ':hover:not(:disabled)': color.danger } },
  value: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  placeholder: { color: color.textSecondary },
  caret: { display: 'inline-flex', color: color.textTertiary },
  positioner: { zIndex: layer.popover },
  popup: {
    boxSizing: 'border-box',
    minWidth: 'var(--anchor-width)',
    maxHeight: 'var(--available-height)',
    overflowY: 'auto',
    padding: space.xs,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    backgroundColor: color.surfaceCard,
    color: color.textPrimary,
    boxShadow: color.shadowLg,
    outline: 'none',
    opacity: { default: 1, '[data-starting-style]': 0, '[data-ending-style]': 0 },
    transitionProperty: 'opacity',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 32,
    boxSizing: 'border-box',
    paddingInline: 10,
    borderRadius: radius.md,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    cursor: 'pointer',
    userSelect: 'none',
    outline: 'none',
    backgroundColor: { default: 'transparent', '[data-highlighted]': color.surfaceQuiet },
  },
  check: { display: 'inline-flex', width: 16, flexShrink: 0, color: color.textPrimary },
})

/** @experimental */
export type SelectOption<Value extends string = string> = { value: Value; label: string }

/** @experimental */
export type SelectProps<Value extends string = string> = {
  value: Value
  onValueChange: (value: NoInfer<Value>) => void
  options: readonly SelectOption<Value>[]
  /** Accessible name when there is no visible label. */
  'aria-label'?: string
  placeholder?: string
  name?: string
  disabled?: boolean
  size?: 'sm' | 'md'
}

/** @experimental */
export function Select<Value extends string>({
  value,
  onValueChange,
  options,
  placeholder,
  size = 'md',
  'aria-label': ariaLabel,
  ...rest
}: SelectProps<Value>) {
  const container = usePortalContainer()
  const invalid = useFieldInvalid()
  const current = options.find((option) => option.value === value)
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => onValueChange(String(next ?? '') as Value)}
      items={options as readonly SelectOption[]}
      {...rest}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        {...stylex.props(
          styles.trigger,
          shared.transition,
          styles[size],
          styles.focus,
          invalid && styles.invalid,
        )}
      >
        <span {...stylex.props(styles.value, !current && styles.placeholder)}>
          {current?.label ?? placeholder ?? ''}
        </span>
        <BaseSelect.Icon {...stylex.props(styles.caret)}>
          <Icon name="chevron-down" size={16} />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal container={container}>
        <BaseSelect.Positioner sideOffset={4} {...stylex.props(styles.positioner)}>
          <BaseSelect.Popup {...stylex.props(styles.popup)}>
            <BaseSelect.List>
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  {...stylex.props(styles.item)}
                >
                  <BaseSelect.ItemIndicator {...stylex.props(styles.check)}>
                    <Icon name="check" size={14} />
                  </BaseSelect.ItemIndicator>
                  <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
