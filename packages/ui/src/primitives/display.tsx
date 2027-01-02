import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Icon, type IconSource } from './icon'
import { shared } from './shared'

const pulse = stylex.keyframes({
  '0%': { opacity: 1 },
  '50%': { opacity: 0.45 },
  '100%': { opacity: 1 },
})

const styles = stylex.create({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    boxSizing: 'border-box',
    width: 'fit-content',
    minHeight: 26,
    paddingInline: 10,
    borderRadius: radius.pill,
    fontFamily: font.core,
    fontSize: typeScale.captionSize,
    fontWeight: weight.regular,
    lineHeight: 1,
    whiteSpace: 'nowrap',
  },
  neutral: { backgroundColor: color.neutralQuiet, color: color.neutral },
  accent: { backgroundColor: color.accentQuiet, color: color.textAccent },
  positive: { backgroundColor: color.positiveQuiet, color: color.positiveText },
  warning: { backgroundColor: color.warningQuiet, color: color.warningText },
  danger: { backgroundColor: color.dangerQuiet, color: color.dangerText },
  dot: {
    width: 8,
    height: 8,
    flexShrink: 0,
    borderRadius: radius.pill,
    backgroundColor: 'currentColor',
  },

  heading: {
    margin: 0,
    color: color.textPrimary,
    fontFamily: font.display,
    fontWeight: weight.regular,
  },
  h1: {
    fontSize: { default: typeScale.title1Size, '@media (max-width: 560px)': 32 },
    lineHeight: typeScale.title1Line,
    letterSpacing: typeScale.title1Tracking,
  },
  h2: {
    fontSize: typeScale.title2Size,
    lineHeight: typeScale.title2Line,
    letterSpacing: typeScale.title2Tracking,
  },
  h3: {
    fontSize: typeScale.title3Size,
    lineHeight: typeScale.title3Line,
    letterSpacing: typeScale.title3Tracking,
  },

  text: {
    margin: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    lineHeight: typeScale.bodySmLine,
    color: color.textPrimary,
  },
  muted: { color: color.textSecondary },
  small: { fontSize: typeScale.captionSize, lineHeight: typeScale.captionLine },
  mono: { fontFamily: font.mono, fontVariantNumeric: 'tabular-nums' },
  toneSuccess: { color: color.positiveText },
  toneDanger: { color: color.dangerText },
  preserveLines: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },

  card: {
    boxSizing: 'border-box',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    color: color.textPrimary,
    boxShadow: color.shadowXs,
  },
  cardInteractive: {
    cursor: 'pointer',
    borderColor: { default: color.borderSubtle, ':hover': color.borderStrong },
    boxShadow: { default: color.shadowXs, ':hover': color.shadowSm },
  },
  cardElevated: { boxShadow: color.shadowMd },

  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 10,
    paddingBlock: 56,
    paddingInline: 20,
    textAlign: 'center',
  },
  emptyCompact: { paddingBlock: 36 },
  emptyMark: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 52,
    height: 52,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: 16,
    backgroundColor: color.surfaceSecondary,
    color: color.textSecondary,
  },
  emptyBody: { maxWidth: '44ch', textWrap: 'pretty' },
  emptyAction: { marginBlockStart: space.s3 },

  skeleton: {
    display: 'block',
    height: 14,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceQuiet,
    animationName: pulse,
    animationDuration: '1.4s',
    animationIterationCount: 'infinite',
    animationTimingFunction: 'ease-in-out',
    '@media (prefers-reduced-motion: reduce)': { animationName: 'none' },
  },
})

/** @experimental */
export type BadgeTone = 'neutral' | 'accent' | 'positive' | 'success' | 'warning' | 'danger'

/** @experimental */
export type BadgeProps = {
  /** `success` is another name for `positive`. */
  tone?: BadgeTone
  /** A 6px dot in the tone's color, before the text. */
  dot?: boolean
  /** A 12px icon before the text. */
  icon?: IconSource
  children: ReactNode
}

/**
 * A small read-only status pill: a dark hue on a light tint of itself.
 *
 * @experimental
 */
export function Badge({ tone = 'neutral', dot, icon, children }: BadgeProps) {
  const key = tone === 'success' ? 'positive' : tone
  return (
    <span {...stylex.props(styles.badge, styles[key])}>
      {dot ? <span aria-hidden="true" {...stylex.props(styles.dot)} /> : null}
      {icon ? <Icon name={icon} size={12} /> : null}
      {children}
    </span>
  )
}

/** @experimental */
export function Heading({ level = 2, children }: { level?: 1 | 2 | 3; children: ReactNode }) {
  const Tag = `h${level}` as const
  return <Tag {...stylex.props(styles.heading, styles[Tag])}>{children}</Tag>
}

/** @experimental */
export function Text({
  muted,
  small,
  mono,
  tone,
  preserveLines,
  children,
  ...rest
}: {
  muted?: boolean
  /** Text somebody typed: keeps its line breaks and wraps long words. */
  preserveLines?: boolean
  /** The 13px caption size. */
  small?: boolean
  /** Numbers, emails, IDs and keys. */
  mono?: boolean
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
        mono && styles.mono,
        tone === 'success' && styles.toneSuccess,
        tone === 'danger' && styles.toneDanger,
        preserveLines && styles.preserveLines,
      )}
    >
      {children}
    </p>
  )
}

/** @experimental */
export function Card({
  interactive,
  elevated,
  children,
  ...rest
}: {
  /** Deepens the border on hover. Pair it with `onClick` or `role`. */
  interactive?: boolean
  elevated?: boolean
} & Omit<ComponentProps<'div'>, 'className' | 'style'>) {
  return (
    <div
      {...rest}
      {...stylex.props(
        styles.card,
        shared.transition,
        shared.glassCard,
        interactive && styles.cardInteractive,
        elevated && styles.cardElevated,
      )}
    >
      {children}
    </div>
  )
}

/** @experimental */
export type EmptyStateProps = {
  /** Shown in a neutral square above the title. */
  icon?: IconSource
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** Less padding, for a table or a card that is empty. */
  compact?: boolean
}

/** @experimental */
export function EmptyState({
  icon = 'sparkles',
  title,
  description,
  action,
  compact,
}: EmptyStateProps) {
  return (
    <div {...stylex.props(styles.empty, compact && styles.emptyCompact)}>
      <div {...stylex.props(styles.emptyMark)}>
        <Icon name={icon} size={20} />
      </div>
      <Heading level={3}>{title}</Heading>
      {description ? (
        <p {...stylex.props(styles.text, styles.muted, styles.emptyBody)}>{description}</p>
      ) : null}
      {action ? <div {...stylex.props(styles.emptyAction)}>{action}</div> : null}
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
