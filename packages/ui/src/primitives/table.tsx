import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, space } from '../tokens.stylex'

const styles = stylex.create({
  // `relative` makes the wrapper the containing block of the visually hidden
  // header text; otherwise that absolutely positioned text escapes the
  // clipping and widens the whole page on a phone.
  scroll: { position: 'relative', overflowX: 'auto', maxWidth: '100%' },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    borderSpacing: 0,
    fontSize: font.md,
    color: color.text,
  },
  th: {
    boxSizing: 'border-box',
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.border,
    backgroundColor: color.surfaceMuted,
    color: color.textMuted,
    fontSize: font.xs,
    fontWeight: 600,
    textAlign: 'start',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    whiteSpace: 'nowrap',
  },
  td: {
    boxSizing: 'border-box',
    paddingBlock: space.sm,
    paddingInline: space.md,
    borderBottomWidth: 1,
    borderBottomStyle: 'solid',
    borderBottomColor: color.border,
    verticalAlign: 'middle',
  },
  tr: {
    backgroundColor: {
      default: 'transparent',
      ':hover': color.surfaceMuted,
    },
  },
  selected: { backgroundColor: `color-mix(in srgb, ${color.accent} 8%, transparent)` },
  sortButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: space.xs,
    margin: 0,
    padding: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    color: 'inherit',
    fontFamily: 'inherit',
    fontSize: 'inherit',
    fontWeight: 'inherit',
    letterSpacing: 'inherit',
    textTransform: 'inherit',
    cursor: 'pointer',
    outline: { default: 'none', ':focus-visible': `2px solid ${color.accent}` },
    outlineOffset: 2,
  },
})

/** A horizontally scrollable table; the page itself never scrolls sideways. */
export function Table({ children, ...rest }: Omit<ComponentProps<'table'>, 'className' | 'style'>) {
  return (
    <div {...stylex.props(styles.scroll)}>
      <table {...rest} {...stylex.props(styles.table)}>
        {children}
      </table>
    </div>
  )
}

export const TableHead = (p: ComponentProps<'thead'>) => <thead {...p} />
export const TableBody = (p: ComponentProps<'tbody'>) => <tbody {...p} />

export function TableRow({
  selected,
  children,
  ...rest
}: { selected?: boolean } & Omit<ComponentProps<'tr'>, 'className' | 'style'>) {
  return (
    <tr {...rest} {...stylex.props(styles.tr, selected && styles.selected)}>
      {children}
    </tr>
  )
}

export function TableCell({
  children,
  ...rest
}: Omit<ComponentProps<'td'>, 'className' | 'style'>) {
  return (
    <td {...rest} {...stylex.props(styles.td)}>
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
  /** Set on a sortable column; `none` shows no arrow yet. */
  sort?: 'asc' | 'desc' | 'none'
  onSort?: () => void
} & Omit<ComponentProps<'th'>, 'className' | 'style' | 'onClick'>) {
  const ariaSort = sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined
  const arrow = sort === 'asc' ? '↑' : sort === 'desc' ? '↓' : ''
  let content: ReactNode = children
  if (sort !== undefined && onSort) {
    content = (
      <button type="button" onClick={onSort} {...stylex.props(styles.sortButton)}>
        {children}
        <span aria-hidden="true">{arrow}</span>
      </button>
    )
  }
  return (
    <th scope="col" aria-sort={ariaSort} {...rest} {...stylex.props(styles.th)}>
      {content}
    </th>
  )
}
