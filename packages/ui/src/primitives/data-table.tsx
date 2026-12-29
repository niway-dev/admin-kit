import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { useAdminKit } from '../context'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { Card, EmptyState } from './display'
import { VisuallyHidden } from './input'
import { RowActions, TableSkeleton } from './shell'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TablePagination,
  TableRow,
} from './table'

type Key<Row> = Extract<keyof Row, string>
type RenderableKey<Row> = {
  [K in Key<Row>]-?: Row[K] extends string | number | null | undefined ? K : never
}[Key<Row>]

type Base<Row> = {
  header: string
  sortable?: boolean
  mono?: boolean | ((row: Row) => boolean)
  muted?: boolean
}

/**
 * `cell` may be left out only when `id` is a text or number field of the row.
 *
 * @experimental
 */
export type DataTableColumn<Row> =
  | (Base<Row> & { id: RenderableKey<Row>; cell?: (row: Row) => ReactNode })
  | (Base<Row> & { id: string; cell: (row: Row) => ReactNode })

/** @experimental */
export type DataTableSort<Id extends string = string> = { by: Id; direction: 'asc' | 'desc' }

type Sorting<Id extends string> =
  | { sort: DataTableSort<Id> | null; onSortChange: (next: DataTableSort<Id>) => void }
  | { sort?: undefined; onSortChange?: undefined }

type Paging =
  | {
      page: { offset: number; limit: number; total: number }
      onPageChange: (offset: number) => void
    }
  | { page?: undefined; onPageChange?: undefined }

type Selecting<Row> =
  | {
      selection: ReadonlyMap<string, Row>
      onSelectionChange: (next: Map<string, Row>) => void
      rowLabel: (row: Row) => string
      /**
       * Replaces "Select all rows on this page" (`all`) and "Select {label}"
       * (`row`, given the row's `rowLabel`). The one left out stays translated.
       */
      selectionLabels?: { all?: string; row?: (label: string) => string }
    }
  | {
      selection?: undefined
      onSelectionChange?: undefined
      rowLabel?: undefined
      selectionLabels?: undefined
    }

/** @experimental */
export type DataTableProps<
  Row,
  Columns extends readonly DataTableColumn<Row>[] = readonly DataTableColumn<Row>[],
> = {
  'aria-label': string
  rows: readonly Row[] | null
  columns: Columns
  /** `default` is 48px rows; `comfortable` is 56px. */
  density?: 'default' | 'comfortable'
  /** Replaces the rows with an alert. Wins over `rows`. */
  error?: string | null
  /** Shows a Retry button in the error state. */
  onRetry?: () => void
  /** Shown when the page has no rows. */
  empty?: ReactNode
  /** Replaces the default pager inside the table frame. A value that renders nothing keeps the pager. */
  footer?: ReactNode
  /** Makes each row focusable and clickable, with Enter opening it. */
  onRowClick?: (row: Row) => void
  /** An actions cell at the end of every row. */
  rowActions?: (row: Row) => ReactNode
} & Sorting<NoInfer<Columns[number]['id']>> &
  Paging &
  Selecting<Row>

type ColumnsOf<Row> = readonly DataTableColumn<Row>[]

/** False for what React draws as nothing, as `flag && <Empty />` can yield. */
function renders(node: ReactNode): boolean {
  return node !== undefined && node !== null && typeof node !== 'boolean' && node !== ''
}

/** @experimental */
export function DataTable<Row extends { id: string }, const Columns extends ColumnsOf<Row>>(
  props: DataTableProps<Row, Columns> & { rowId?: (row: Row) => string },
): ReactNode
/** @experimental */
export function DataTable<Row extends object, const Columns extends ColumnsOf<Row>>(
  props: DataTableProps<Row, Columns> & { rowId: (row: Row) => string },
): ReactNode
export function DataTable<Row extends object, const Columns extends ColumnsOf<Row>>({
  'aria-label': ariaLabel,
  rows,
  columns,
  rowId,
  sort,
  onSortChange,
  page,
  onPageChange,
  selection,
  onSelectionChange,
  rowLabel,
  selectionLabels,
  density = 'default',
  error,
  onRetry,
  empty,
  footer,
  onRowClick,
  rowActions,
}: DataTableProps<Row, Columns> & { rowId?: (row: Row) => string }): ReactNode {
  const { t } = useAdminKit()
  const comfortable = density === 'comfortable'

  if (error) {
    return (
      <Card role="alert">
        <EmptyState
          icon="cloud-off"
          title={t('panel.sectionError.title')}
          description={error}
          action={onRetry ? <Button onClick={onRetry}>{t('common.retry')}</Button> : undefined}
        />
      </Card>
    )
  }

  if (rows === null) return <TableSkeleton label={t('common.loading')} />

  const pageRows = rows
  const getRowId = (row: Row): string =>
    rowId ? rowId(row) : String((row as { id?: unknown }).id ?? '')
  const selected = selection
  const hasSelection = selected !== undefined
  const allSelected =
    pageRows.length > 0 &&
    selected !== undefined &&
    pageRows.every((row) => selected.has(getRowId(row)))
  const someSelected = selected !== undefined && pageRows.some((row) => selected.has(getRowId(row)))
  const currentSort = sort as DataTableSort<string> | null | undefined
  const notifySort = onSortChange as ((next: DataTableSort<string>) => void) | undefined

  function toggleAll(checked: boolean) {
    if (!selected || !onSelectionChange) return
    const next = new Map(selected)
    for (const row of pageRows) {
      const id = getRowId(row)
      if (checked) next.set(id, row)
      else next.delete(id)
    }
    onSelectionChange(next)
  }

  function toggleRow(row: Row, checked: boolean) {
    if (!selected || !onSelectionChange) return
    const next = new Map(selected)
    const id = getRowId(row)
    if (checked) next.set(id, row)
    else next.delete(id)
    onSelectionChange(next)
  }

  function rowClickHandler(row: Row, click: (row: Row) => void) {
    return (event: ReactMouseEvent<HTMLTableRowElement>) => {
      const target = event.target
      const element = event.currentTarget
      // React bubbles clicks out of portals, so a dialog or menu opened from a
      // cell lands here although it is not inside the row.
      if (!(target instanceof Element) || !element.contains(target)) return
      // Only a control inside the row counts; `closest` also walks past it.
      const control = target.closest(OWN_ACTION)
      if (control && element.contains(control)) return
      click(row)
    }
  }

  function defaultCell(row: Row, id: string): ReactNode {
    const value = (row as Record<string, unknown>)[id]
    if (value === null || value === undefined || value === '') return t('common.none')
    return String(value)
  }

  const columnCount = columns.length + (hasSelection ? 1 : 0) + (rowActions !== undefined ? 1 : 0)
  const pager = renders(footer) ? (
    footer
  ) : page && onPageChange !== undefined && (pageRows.length > 0 || page.offset > 0) ? (
    <TablePagination page={page} onPageChange={onPageChange} />
  ) : undefined

  return (
    <Table aria-label={ariaLabel} footer={pager}>
      <TableHead>
        <TableRow>
          {hasSelection ? (
            <TableHeaderCell>
              <Checkbox
                aria-label={selectionLabels?.all ?? t('common.selectAll')}
                checked={allSelected}
                indeterminate={someSelected && !allSelected}
                disabled={pageRows.length === 0}
                onCheckedChange={toggleAll}
              />
            </TableHeaderCell>
          ) : null}
          {columns.map((column) => {
            const sortable = Boolean(column.sortable && notifySort)
            const active = currentSort?.by === column.id ? currentSort.direction : 'none'
            return (
              <TableHeaderCell
                key={column.id}
                sort={sortable ? active : undefined}
                onSort={
                  sortable && notifySort
                    ? () =>
                        notifySort({
                          by: column.id,
                          direction:
                            currentSort?.by === column.id && currentSort.direction === 'asc'
                              ? 'desc'
                              : 'asc',
                        })
                    : undefined
                }
              >
                {column.header}
              </TableHeaderCell>
            )
          })}
          {rowActions ? (
            <TableHeaderCell>
              <VisuallyHidden>{t('common.actions')}</VisuallyHidden>
            </TableHeaderCell>
          ) : null}
        </TableRow>
      </TableHead>
      <TableBody>
        {pageRows.map((row) => {
          const id = getRowId(row)
          const click = onRowClick
          const label = rowLabel?.(row) ?? id
          return (
            <TableRow
              key={id}
              selected={selected?.has(id) ?? false}
              interactive={click !== undefined}
              tabIndex={click ? 0 : undefined}
              onClick={click ? rowClickHandler(row, click) : undefined}
              onKeyDown={
                click
                  ? (event) => {
                      if (event.target === event.currentTarget && event.key === 'Enter') {
                        click(row)
                      }
                    }
                  : undefined
              }
            >
              {hasSelection ? (
                <TableCell tall={comfortable} data-row-ignore="">
                  <Checkbox
                    aria-label={selectionLabels?.row?.(label) ?? t('common.selectRow', { label })}
                    checked={selected?.has(id) ?? false}
                    onCheckedChange={(checked) => toggleRow(row, checked)}
                  />
                </TableCell>
              ) : null}
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  tall={comfortable}
                  mono={typeof column.mono === 'function' ? column.mono(row) : column.mono}
                  muted={column.muted}
                >
                  {column.cell ? column.cell(row) : defaultCell(row, column.id)}
                </TableCell>
              ))}
              {rowActions ? (
                <TableCell tall={comfortable} data-row-ignore="">
                  <RowActions>{rowActions(row)}</RowActions>
                </TableCell>
              ) : null}
            </TableRow>
          )
        })}
        {pageRows.length === 0 && renders(empty) ? (
          <TableRow>
            <TableCell colSpan={columnCount}>{empty}</TableCell>
          </TableRow>
        ) : null}
      </TableBody>
    </Table>
  )
}

/**
 * A click inside one of these does its own thing and does not open the row. The
 * selection and actions cells are marked so a near miss on their controls does
 * not open it either.
 */
const OWN_ACTION = [
  'button, a, input, textarea, select, label, summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[data-row-ignore]',
  ...[
    'button',
    'checkbox',
    'combobox',
    'link',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'slider',
    'spinbutton',
    'switch',
    'tab',
    'textbox',
  ].map((role) => `[role="${role}"]`),
].join(', ')
