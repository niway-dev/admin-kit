import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    boxSizing: 'border-box',
    paddingBlock: 2,
    paddingInline: space.sm,
    borderRadius: radius.pill,
    fontSize: font.xs,
    fontWeight: 500,
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
  },
  neutral: { backgroundColor: color.surfaceMuted, color: color.textMuted },
  accent: {
    backgroundColor: `color-mix(in srgb, ${color.accent} 14%, transparent)`,
    // Pulled toward the text color so it stays readable on both schemes,
    // whatever accent the host brands the panel with.
    color: `color-mix(in srgb, ${color.accent} 65%, ${color.text})`,
  },
  success: {
    backgroundColor: `color-mix(in srgb, ${color.success} 14%, transparent)`,
    color: color.success,
  },
  warning: {
    backgroundColor: `color-mix(in srgb, ${color.warning} 14%, transparent)`,
    color: color.warning,
  },
  danger: {
    backgroundColor: `color-mix(in srgb, ${color.danger} 14%, transparent)`,
    color: color.danger,
  },
  heading: {
    margin: 0,
    color: color.text,
    fontFamily: 'inherit',
    fontWeight: 600,
    lineHeight: 1.25,
  },
  h1: { fontSize: font.xxl },
  h2: { fontSize: font.xl },
  h3: { fontSize: font.lg },
  text: { margin: 0, fontFamily: 'inherit', lineHeight: 1.5 },
  muted: { color: color.textMuted },
  small: { fontSize: font.sm },
  toneSuccess: { color: color.success },
  toneDanger: { color: color.danger },
  card: {
    boxSizing: 'border-box',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
    color: color.text,
  },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: space.sm,
    paddingBlock: space.xxl,
    paddingInline: space.xl,
    textAlign: 'center',
  },
  skeleton: {
    display: 'block',
    height: 14,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceMuted,
    animationName: stylex.keyframes({
      '0%': { opacity: 1 },
      '50%': { opacity: 0.45 },
      '100%': { opacity: 1 },
    }),
    animationDuration: '1.4s',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-in-out',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
})

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span {...stylex.props(styles.badge, styles[tone])}>{children}</span>
}

export function Heading({ level = 2, children }: { level?: 1 | 2 | 3; children: ReactNode }) {
  const Tag = `h${level}` as const
  return <Tag {...stylex.props(styles.heading, styles[Tag])}>{children}</Tag>
}

export function Text({
  muted,
  small,
  tone,
  children,
  ...rest
}: {
  muted?: boolean
  small?: boolean
  tone?: 'success' | 'danger'
  children: ReactNode
} & Omit<ComponentProps<'p'>, 'className' | 'style' | 'children'>) {
  return (
    <p
      {...rest}
      {...stylex.props(
        styles.text,
        muted && styles.muted,
        small && styles.small,
        tone === 'success' && styles.toneSuccess,
        tone === 'danger' && styles.toneDanger,
      )}
    >
      {children}
    </p>
  )
}

export function Card({ children, ...rest }: Omit<ComponentProps<'div'>, 'className' | 'style'>) {
  return (
    <div {...rest} {...stylex.props(styles.card)}>
      {children}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
}) {
  return (
    <div {...stylex.props(styles.empty)}>
      <Heading level={3}>{title}</Heading>
      {description ? <Text muted>{description}</Text> : null}
      {action}
    </div>
  )
}

/** A placeholder bar. `width` and `height` are numbers (px) or any CSS length. */
export function Skeleton({
  width = '100%',
  height = 14,
}: {
  width?: string | number
  height?: string | number
}) {
  return <span aria-hidden="true" {...stylex.props(styles.skeleton)} style={{ width, height }} />
}
