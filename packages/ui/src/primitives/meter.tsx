import * as stylex from '@stylexjs/stylex'
import type { ReactNode } from 'react'
import { useAdminKit } from '../context'
import { color, font, motion, radius, space, typeScale, weight } from '../tokens.stylex'

const styles = stylex.create({
  root: {
    display: 'flex',
    flexDirection: 'column',
    gap: space.s3,
    minWidth: 0,
    width: '100%',
    fontFamily: font.core,
    fontSize: typeScale.captionSize,
    lineHeight: 1.3,
  },
  compact: { width: 140, maxWidth: '100%', gap: space.s2, fontSize: typeScale.microSize },
  text: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: space.sm,
    minWidth: 0,
  },
  label: { color: color.textPrimary, fontWeight: weight.medium },
  detail: { color: color.textSecondary, fontVariantNumeric: 'tabular-nums' },
  track: {
    display: 'block',
    height: 6,
    overflow: 'hidden',
    borderRadius: radius.pill,
    backgroundColor: color.borderSubtle,
  },
  trackCompact: { height: 4 },
  fill: {
    display: 'block',
    height: '100%',
    borderRadius: radius.pill,
    transitionProperty: 'width',
    transitionDuration: motion.base,
    transitionTimingFunction: motion.easeOut,
  },
  fillWidth: (percent: number) => ({ width: `${percent}%` }),
  neutral: { backgroundColor: color.neutral },
  accent: { backgroundColor: color.accent },
  positive: { backgroundColor: color.positive },
  warning: { backgroundColor: color.warning },
  danger: { backgroundColor: color.danger },
})

/** @experimental */
export type MeterProps = {
  value: number
  max: number
  /** Shown above the bar, and its accessible name. */
  label?: string
  /** Shown beside the label, e.g. "0 B of 250 MB". A string is also what is read out. */
  detail?: ReactNode
  tone?: 'neutral' | 'accent' | 'positive' | 'warning' | 'danger'
  /** A narrow, thinner bar, e.g. in a list row. */
  compact?: boolean
}

/**
 * How much of a quota is used. The bar stays between empty and full, whatever
 * the numbers say.
 *
 * @experimental
 */
export function Meter({ value, max, label, detail, tone = 'neutral', compact }: MeterProps) {
  const { t } = useAdminKit()
  const limit = Number.isFinite(max) && max > 0 ? max : 0
  const now = Number.isFinite(value) ? Math.min(Math.max(value, 0), limit) : 0
  const percent = limit > 0 ? (now / limit) * 100 : 0
  const hasDetail = detail !== null && detail !== undefined && detail !== false && detail !== ''
  return (
    <div {...stylex.props(styles.root, compact && styles.compact)}>
      {label || hasDetail ? (
        <span {...stylex.props(styles.text)}>
          {label ? <span {...stylex.props(styles.label)}>{label}</span> : null}
          {hasDetail ? <span {...stylex.props(styles.detail)}>{detail}</span> : null}
        </span>
      ) : null}
      <span
        role="meter"
        aria-label={label ?? t('common.usage')}
        aria-valuenow={now}
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuetext={typeof detail === 'string' ? detail : undefined}
        {...stylex.props(styles.track, compact && styles.trackCompact)}
      >
        <span {...stylex.props(styles.fill, styles[tone], styles.fillWidth(percent))} />
      </span>
    </div>
  )
}
