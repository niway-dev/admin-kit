import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { useAdminKit } from '../context'
import { color, font, radius, typeScale, weight } from '../tokens.stylex'
import { Button } from './button'
import { Icon } from './icon'
import { shared } from './shared'
import { FilterBar, FilterText } from './shell'

const styles = stylex.create({
  // The frame is a card. `relative` makes the scroller the containing block of
  // the visually hidden header text; otherwise that absolutely positioned text
  // escapes the clipping and widens the whole page on a phone.
  frame: {
    position: 'relative',
    maxWidth: '100%',
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.lg,
    boxShadow: color.shadowXs,
  },
  scroll: { overflowX: 'auto' },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBlock: 10,
    paddingInline: 16,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.borderSubtle,
    fontSize: typeScale.captionSize,
    color: color.textSecondary,
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    borderSpacing: 0,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    color: color.textPrimary,
  },
  th: {
    boxSizing: 'border-box',
    height: 46,
    paddingBlock: 0,
    paddingInlineStart: { default: 7, ':first-child': 18 },
    paddingInlineEnd: { default: 7, ':last-child': 14 },
    borderTopWidth: 0,
    borderTopStyle: 'solid',
    borderTopColor: color.borderSubtle,
    borderRightWidth: 0,
    borderRightStyle: 'solid',
    borderRightColor: color.borderSubtle,
    borderBottomWidth: 0,
    borderBottomStyle: 'solid',
    borderBottomColor: color.borderSubtle,
    borderLeftWidth: 0,
    borderLeftStyle: 'solid',
    borderLeftColor: color.borderSubtle,
    verticalAlign: 'middle',
    color: color.textSecondary,
    fontSize: typeScale.captionSize,
    fontWeight: weight.regular,
    textAlign: 'start',
    whiteSpace: 'nowrap',
  },
  // `height` is a minimum in a table, so the block padding only shows once text
  // wraps. 5px is the most that leaves a row with a 36px control at 48px.
  td: {
    boxSizing: 'border-box',
    height: 54,
    paddingBlock: 0,
    paddingInlineStart: { default: 7, ':first-child': 18 },
    paddingInlineEnd: { default: 7, ':last-child': 14 },
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.borderSubtle,
    borderRightWidth: 0,
    borderRightStyle: 'solid',
    borderRightColor: color.borderSubtle,
    borderBottomWidth: 0,
    borderBottomStyle: 'solid',
    borderBottomColor: color.borderSubtle,
    borderLeftWidth: 0,
    borderLeftStyle: 'solid',
    borderLeftColor: color.borderSubtle,
    verticalAlign: 'middle',
    whiteSpace: 'nowrap',
  },
  // A `th` in the body carries the same row rule and height as its cells.
  rowHeader: { height: 54, paddingBlock: 0, borderTopWidth: 1 },
  tall: { height: 64 },
  mono: {
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
  },
  muted: { color: color.textSecondary },
  tr: {
    backgroundColor: {
      default: 'transparent',
      ':hover': `color-mix(in srgb, ${color.textPrimary} 6%, transparent)`,
    },
    transitionProperty: 'background-color',
    transitionDuration: '140ms',
  },
  interactive: { cursor: 'pointer' },
  rowFocus: {
    outline: { default: 'none', ':focus-visible': '2px solid transparent' },
    outlineOffset: -2,
    boxShadow: { default: null, ':focus-visible': `inset 0 0 0 2px ${color.borderAccent}` },
  },
  // The design marks selected rows with the quiet accent tint.
  selected: { backgroundColor: { default: color.accentQuiet, ':hover': color.accentQuiet } },
  sortButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    margin: 0,
    padding: 0,
    borderWidth: 0,
    borderRadius: radius.xs,
    backgroundColor: 'transparent',
    color: { default: 'inherit', ':hover': color.textPrimary },
    fontFamily: 'inherit',
    fontSize: 'inherit',
    fontWeight: 'inherit',
    cursor: 'pointer',
  },
  sortActive: { color: color.textPrimary },
  sortIcon: { display: 'inline-flex', opacity: 0.55 },
})

/**
 * A card-framed table; it scrolls sideways inside its frame, the page itself
 * never does. `footer` sits inside the frame under the rows, e.g. pagination.
 *
 * @experimental
 */
export function Table({
  children,
  footer,
  ...rest
}: { footer?: ReactNode } & Omit<ComponentProps<'table'>, 'className' | 'style'>) {
  return (
    <div {...stylex.props(styles.frame, shared.glassCard)}>
      <div {...stylex.props(styles.scroll)}>
        <table {...rest} {...stylex.props(styles.table)}>
          {children}
        </table>
      </div>
      {footer ? <div {...stylex.props(styles.footer)}>{footer}</div> : null}
    </div>
  )
}

/** @experimental */
export type TableHeadProps = Omit<ComponentProps<'thead'>, 'className' | 'style'>
/** @experimental */
export type TableBodyProps = Omit<ComponentProps<'tbody'>, 'className' | 'style'>

/** @experimental */
export const TableHead = (p: TableHeadProps) => <thead {...p} />
/** @experimental */
export const TableBody = (p: TableBodyProps) => <tbody {...p} />

/** @experimental */
export function TableRow({
  selected,
  interactive,
  children,
  ...rest
}: {
  selected?: boolean
  /** The row opens something when clicked: a pointer cursor and an inset focus ring. */
  interactive?: boolean
} & Omit<ComponentProps<'tr'>, 'className' | 'style'>) {
  return (
    <tr
      {...rest}
      {...stylex.props(
        styles.tr,
        interactive && styles.interactive,
        interactive && styles.rowFocus,
        selected && styles.selected,
      )}
    >
      {children}
    </tr>
  )
}

/** @experimental */
export function TableCell({
  mono,
  muted,
  tall,
  children,
  ...rest
}: {
  /** Numbers, emails and IDs: Geist Mono, tabular. */
  mono?: boolean
  muted?: boolean
  /** A 56px row, for a cell with two lines. */
  tall?: boolean
} & Omit<ComponentProps<'td'>, 'className' | 'style'>) {
  return (
    <td
      {...rest}
      {...stylex.props(styles.td, tall && styles.tall, mono && styles.mono, muted && styles.muted)}
    >
      {children}
    </td>
  )
}

/** @experimental */
export function TableHeaderCell({
  children,
  sort,
  onSort,
  scope = 'col',
  ...rest
}: {
  /** Set on a sortable column; `none` shows no direction yet. */
  sort?: 'asc' | 'desc' | 'none'
  onSort?: () => void
} & Omit<ComponentProps<'th'>, 'className' | 'style' | 'onClick'>) {
  const ariaSort = sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined
  let content: ReactNode = children
  if (sort !== undefined && onSort) {
    content = (
      <button
        type="button"
        onClick={onSort}
        {...stylex.props(styles.sortButton, shared.focusRing, sort !== 'none' && styles.sortActive)}
      >
        {children}
        <span aria-hidden="true" {...stylex.props(styles.sortIcon)}>
          <Icon
            name={sort === 'asc' ? 'arrow-up' : sort === 'desc' ? 'arrow-down' : 'arrow-up-down'}
            size={12}
          />
        </span>
      </button>
    )
  }
  return (
    <th
      scope={scope}
      aria-sort={ariaSort}
      {...rest}
      {...stylex.props(styles.th, scope === 'row' && styles.rowHeader)}
    >
      {content}
    </th>
  )
}

/** @experimental */
export type TablePaginationProps = {
  page: { offset: number; limit: number; total: number }
  onPageChange: (offset: number) => void
}

/**
 * The range, page count and Previous/Next buttons inside a table footer.
 *
 * @experimental
 */
export function TablePagination({ page, onPageChange }: TablePaginationProps) {
  const { t } = useAdminKit()
  const { offset, limit, total } = page
  // A limit of zero or less (or NaN) has no pages to move between.
  const paged = limit > 0
  const from = offset + 1
  const to = paged ? Math.min(offset + limit, total) : 0
  const pages = paged ? Math.max(1, Math.ceil(total / limit)) : 1
  // Past the last page (rows were deleted) this would read "Page 2 of 1".
  const current = paged ? Math.min(pages, Math.floor(offset / limit) + 1) : 1
  return (
    <>
      <span>{from > to ? t('common.rangeEmpty') : t('common.range', { from, to, total })}</span>
      <FilterBar>
        <FilterText>{t('common.page', { page: current, pages })}</FilterText>
        <Button
          size="sm"
          iconLeft="chevron-left"
          disabled={!paged || offset <= 0}
          // From past the end, go straight to the last page that has rows.
          onClick={() => onPageChange(Math.max(0, Math.min(offset - limit, (pages - 1) * limit)))}
        >
          {t('common.previous')}
        </Button>
        <Button
          size="sm"
          iconRight="chevron-right"
          disabled={!paged || offset + limit >= total}
          onClick={() => onPageChange(offset + limit)}
        >
          {t('common.next')}
        </Button>
      </FilterBar>
    </>
  )
}
