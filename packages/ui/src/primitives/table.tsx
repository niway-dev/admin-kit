import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, typeScale, weight } from '../tokens.stylex'
import { Icon } from './icon'
import { shared } from './shared'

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
    backgroundColor: color.surfaceCard,
    boxShadow: color.shadowXs,
  },
  scroll: { overflowX: 'auto' },
  footer: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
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
    height: 40,
    paddingBlock: 0,
    paddingInline: 12,
    color: color.textSecondary,
    fontSize: 12,
    fontWeight: weight.medium,
    textAlign: 'start',
    whiteSpace: 'nowrap',
  },
  td: {
    boxSizing: 'border-box',
    height: 48,
    paddingBlock: 0,
    paddingInline: 12,
    borderTopWidth: 1,
    borderTopStyle: 'solid',
    borderTopColor: color.borderSubtle,
    verticalAlign: 'middle',
  },
  tall: { height: 56 },
  mono: {
    fontFamily: font.mono,
    fontSize: typeScale.captionSize,
    fontVariantNumeric: 'tabular-nums',
  },
  muted: { color: color.textSecondary },
  tr: {
    backgroundColor: { default: 'transparent', ':hover': color.surfaceHover },
    transitionProperty: 'background-color',
    transitionDuration: '140ms',
  },
  interactive: { cursor: 'pointer' },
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
 */
export function Table({
  children,
  footer,
  ...rest
}: { footer?: ReactNode } & Omit<ComponentProps<'table'>, 'className' | 'style'>) {
  return (
    <div {...stylex.props(styles.frame)}>
      <div {...stylex.props(styles.scroll)}>
        <table {...rest} {...stylex.props(styles.table)}>
          {children}
        </table>
      </div>
      {footer ? <div {...stylex.props(styles.footer)}>{footer}</div> : null}
    </div>
  )
}

export const TableHead = (p: ComponentProps<'thead'>) => <thead {...p} />
export const TableBody = (p: ComponentProps<'tbody'>) => <tbody {...p} />

export function TableRow({
  selected,
  interactive,
  children,
  ...rest
}: {
  selected?: boolean
  /** The row opens something when clicked: a pointer cursor. */
  interactive?: boolean
} & Omit<ComponentProps<'tr'>, 'className' | 'style'>) {
  return (
    <tr
      {...rest}
      {...stylex.props(styles.tr, interactive && styles.interactive, selected && styles.selected)}
    >
      {children}
    </tr>
  )
}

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

export function TableHeaderCell({
  children,
  sort,
  onSort,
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
    <th scope="col" aria-sort={ariaSort} {...rest} {...stylex.props(styles.th)}>
      {content}
    </th>
  )
}
