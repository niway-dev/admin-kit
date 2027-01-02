import * as stylex from '@stylexjs/stylex'
import { Children, type ReactNode } from 'react'
import { useAdminKit } from '../context'
import { color, font, radius, space, typeScale, weight } from '../tokens.stylex'
import { Skeleton } from './display'
import { isRowClick } from './row-click'
import { shared } from './shared'

const styles = stylex.create({
  banner: {
    boxSizing: 'border-box',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingBlock: space.md,
    paddingInline: space.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderRadius: radius.lg,
    color: color.textPrimary,
    fontFamily: font.core,
  },
  bannerNeutral: { borderColor: color.borderSubtle },
  bannerAccent: { borderColor: color.borderAccent, backgroundColor: color.accentQuiet },
  bannerText: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 200,
    gap: space.s1,
    minWidth: 0,
  },
  bannerTitle: { fontSize: typeScale.bodySmSize, fontWeight: weight.semibold, lineHeight: 1.4 },
  bannerDescription: {
    fontSize: typeScale.captionSize,
    lineHeight: typeScale.captionLine,
    color: color.textSecondary,
  },
  bannerActions: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },

  frame: {
    boxSizing: 'border-box',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    color: color.textPrimary,
    boxShadow: color.shadowXs,
    fontFamily: font.core,
  },
  list: { margin: 0, padding: 0, listStyleType: 'none' },
  row: {
    boxSizing: 'border-box',
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    paddingBlock: 14,
    paddingInline: space.lg,
    borderBlockStartWidth: { default: 1, ':first-child': 0 },
    borderBlockStartStyle: 'solid',
    borderBlockStartColor: color.borderSubtle,
  },
  clickable: {
    cursor: 'pointer',
    backgroundColor: {
      default: 'transparent',
      ':hover': `color-mix(in srgb, ${color.textPrimary} 6%, transparent)`,
    },
  },
  selected: { backgroundColor: { default: color.accentQuiet, ':hover': color.accentQuiet } },
  leading: { display: 'flex', flexShrink: 0 },
  main: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 160,
    gap: space.sm,
    minWidth: 0,
  },
  titles: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: space.s1,
    minWidth: 0,
    maxWidth: '100%',
  },
  button: {
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: 'transparent',
    color: 'inherit',
    fontFamily: 'inherit',
    textAlign: 'start',
    cursor: 'pointer',
  },
  title: {
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.medium,
    lineHeight: 1.4,
  },
  subtitle: {
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
    lineHeight: 1.4,
    color: color.textSecondary,
  },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
    minWidth: 0,
    fontSize: typeScale.captionSize,
    color: color.textSecondary,
  },
  actions: {
    display: 'flex',
    flexShrink: 0,
    alignItems: 'center',
    gap: space.s2,
    marginInlineStart: 'auto',
  },
  skeletonText: { display: 'grid', flexGrow: 1, gap: space.sm, maxWidth: 260 },
})

const hasContent = (node: ReactNode) =>
  node !== null && node !== undefined && node !== false && node !== ''

/** @experimental */
export type ActionBannerProps = {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  tone?: 'neutral' | 'accent'
}

/**
 * A slim bar of calls to action, e.g. "Invite people" above a list.
 *
 * @experimental
 */
export function ActionBanner({ title, description, actions, tone = 'neutral' }: ActionBannerProps) {
  return (
    <div
      {...stylex.props(
        styles.banner,
        shared.glassCard,
        tone === 'accent' ? styles.bannerAccent : styles.bannerNeutral,
      )}
    >
      <div {...stylex.props(styles.bannerText)}>
        {hasContent(title) ? <span {...stylex.props(styles.bannerTitle)}>{title}</span> : null}
        {hasContent(description) ? (
          <span {...stylex.props(styles.bannerDescription)}>{description}</span>
        ) : null}
      </div>
      {hasContent(actions) ? <div {...stylex.props(styles.bannerActions)}>{actions}</div> : null}
    </div>
  )
}

/** @experimental */
export type EntityListProps = {
  /** `EntityRow`s. */
  children: ReactNode
  'aria-label'?: string
  /** Shown when there are no rows. */
  empty?: ReactNode
  /** Bars stand in for the rows. */
  loading?: boolean
}

/**
 * A framed, stacked list of people or accounts.
 *
 * @experimental
 */
export function EntityList({ children, 'aria-label': ariaLabel, empty, loading }: EntityListProps) {
  const { t } = useAdminKit()
  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={t('common.loading')}
        {...stylex.props(styles.frame, shared.glassCard)}
      >
        {[1, 2, 3].map((n) => (
          <div key={n} {...stylex.props(styles.row)}>
            <Skeleton width={36} height={36} />
            <div {...stylex.props(styles.skeletonText)}>
              <Skeleton height={12} width="60%" />
              <Skeleton height={10} />
            </div>
          </div>
        ))}
      </div>
    )
  }
  // `toArray` drops what React draws as nothing (`null`, `false`).
  const none = Children.toArray(children).length === 0
  return (
    <div {...stylex.props(styles.frame, shared.glassCard)}>
      {none && empty ? (
        empty
      ) : (
        <ul role="list" aria-label={ariaLabel} {...stylex.props(styles.list)}>
          {children}
        </ul>
      )}
    </div>
  )
}

/** @experimental */
export type EntityRowProps = {
  /** E.g. an `Avatar`. */
  leading?: ReactNode
  title: ReactNode
  subtitle?: ReactNode
  /** Beside the title, e.g. a status `Badge`. */
  badge?: ReactNode
  /** The host's slot on the right: a plan badge, a `Meter`, dates. */
  meta?: ReactNode
  /** Controls at the end of the row, e.g. an `ActionMenu`. Their clicks do not open the row. */
  actions?: ReactNode
  /**
   * Makes the row open something. The title and subtitle become its button, so
   * keep controls and block elements out of them.
   */
  onClick?: () => void
  selected?: boolean
}

/**
 * One person or account in an `EntityList`.
 *
 * @experimental
 */
export function EntityRow({
  leading,
  title,
  subtitle,
  badge,
  meta,
  actions,
  onClick,
  selected,
}: EntityRowProps) {
  const text = (
    <>
      <span {...stylex.props(styles.title)}>{title}</span>
      {hasContent(subtitle) ? <span {...stylex.props(styles.subtitle)}>{subtitle}</span> : null}
    </>
  )
  const current = selected ? true : undefined
  return (
    // The whole row is a bigger target for the mouse; the button inside is what
    // the keyboard and screen readers use.
    <li
      aria-current={onClick ? undefined : current}
      onClick={
        onClick
          ? (event) => {
              if (isRowClick(event)) onClick()
            }
          : undefined
      }
      {...stylex.props(
        styles.row,
        onClick && shared.transition,
        onClick && styles.clickable,
        selected && styles.selected,
      )}
    >
      {hasContent(leading) ? <div {...stylex.props(styles.leading)}>{leading}</div> : null}
      <div {...stylex.props(styles.main)}>
        {onClick ? (
          <button
            type="button"
            onClick={() => onClick()}
            aria-current={current}
            {...stylex.props(styles.titles, styles.button, shared.focusRing)}
          >
            {text}
          </button>
        ) : (
          <div {...stylex.props(styles.titles)}>{text}</div>
        )}
        {badge}
      </div>
      {hasContent(meta) ? <div {...stylex.props(styles.meta)}>{meta}</div> : null}
      {hasContent(actions) ? (
        <div data-row-ignore="" {...stylex.props(styles.actions)}>
          {actions}
        </div>
      ) : null}
    </li>
  )
}
