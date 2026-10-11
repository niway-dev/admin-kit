import { Select as BaseSelect } from '@base-ui/react/select'
import * as stylex from '@stylexjs/stylex'
import { usePortalContainer } from '../theme'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  trigger: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    width: '100%',
    minWidth: 120,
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
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `1px solid ${color.accent}` },
    opacity: { default: 1, ':disabled': 0.5 },
  },
  small: { minHeight: 30, fontSize: font.sm },
  value: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  placeholder: { color: color.textMuted },
  caret: { color: color.textMuted, fontSize: font.xs },
  positioner: { zIndex: 60 },
  popup: {
    boxSizing: 'border-box',
    minWidth: 'var(--anchor-width)',
    maxHeight: 'var(--available-height)',
    overflowY: 'auto',
    padding: space.xs,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: radius.md,
    backgroundColor: color.surface,
    color: color.text,
    boxShadow: `0 8px 24px ${color.shadow}`,
    outline: 'none',
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    gap: space.sm,
    paddingBlock: 6,
    paddingInline: space.md,
    borderRadius: radius.sm,
    fontSize: font.md,
    cursor: 'pointer',
    userSelect: 'none',
    outline: 'none',
    backgroundColor: { default: 'transparent', '[data-highlighted]': color.surfaceHover },
  },
  check: { width: 14, color: color.accent },
})

export type SelectOption = { value: string; label: string }

export type SelectProps = {
  value: string
  onValueChange: (value: string) => void
  options: readonly SelectOption[]
  /** Accessible name when there is no visible label. */
  'aria-label'?: string
  placeholder?: string
  name?: string
  disabled?: boolean
  size?: 'sm' | 'md'
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  size = 'md',
  'aria-label': ariaLabel,
  ...rest
}: SelectProps) {
  const container = usePortalContainer()
  const current = options.find((option) => option.value === value)
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(next) => onValueChange(String(next ?? ''))}
      items={options as SelectOption[]}
      {...rest}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        {...stylex.props(styles.trigger, size === 'sm' && styles.small)}
      >
        <span {...stylex.props(styles.value, !current && styles.placeholder)}>
          {current?.label ?? placeholder ?? ''}
        </span>
        <BaseSelect.Icon {...stylex.props(styles.caret)}>▾</BaseSelect.Icon>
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
                    ✓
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
