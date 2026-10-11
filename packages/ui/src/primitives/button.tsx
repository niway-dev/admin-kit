import { Button as BaseButton } from '@base-ui/react/button'
import * as stylex from '@stylexjs/stylex'
import type { ComponentProps } from 'react'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  base: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    margin: 0,
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.md,
    fontFamily: 'inherit',
    fontWeight: 500,
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
    cursor: { default: 'pointer', ':disabled': 'not-allowed' },
    opacity: { default: 1, ':disabled': 0.5 },
    outline: { default: 'none', ':focus-visible': `2px solid ${color.accent}` },
    outlineOffset: 2,
    textDecoration: 'none',
    userSelect: 'none',
  },
  md: { minHeight: 36, paddingBlock: 0, paddingInline: space.lg, fontSize: font.md },
  sm: { minHeight: 30, paddingBlock: 0, paddingInline: space.md, fontSize: font.sm },
  primary: {
    backgroundColor: color.accent,
    borderColor: color.accent,
    color: color.accentText,
    filter: { default: null, ':hover:not(:disabled)': 'brightness(0.94)' },
  },
  secondary: {
    backgroundColor: { default: color.surface, ':hover:not(:disabled)': color.surfaceHover },
    borderColor: color.borderStrong,
    color: color.text,
  },
  ghost: {
    backgroundColor: { default: 'transparent', ':hover:not(:disabled)': color.surfaceHover },
    borderColor: 'transparent',
    color: color.text,
  },
  danger: {
    backgroundColor: { default: color.surface, ':hover:not(:disabled)': color.surfaceHover },
    borderColor: color.danger,
    color: color.danger,
  },
})

export type ButtonProps = Omit<ComponentProps<typeof BaseButton>, 'className' | 'style'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
}

export function Button({ variant = 'secondary', size = 'md', ...props }: ButtonProps) {
  return (
    <BaseButton
      type="button"
      {...props}
      {...stylex.props(styles.base, styles[size], styles[variant])}
    />
  )
}
