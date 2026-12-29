import { Mail } from 'lucide-react'
import { useState } from 'react'
import {
  DataTable,
  type DataTableColumn,
  type DataTableProps,
  type DataTableSort,
} from './data-table'
import type { IconSource } from './icon'
import { Select } from './select'
import { TableBody, TableHead } from './table'
import { Tabs } from './tabs'
import { Textarea } from './textarea'

type Invite = { entryId: string; email: string; sentAt: number | null; meta: { a: 1 } }
type User = { id: string; name: string; tags: string[] }
declare const invites: Invite[] | null
declare const users: User[]
declare const errorText: string | null
const eq = <T,>(v: T) => v

export const minimal = (
  <DataTable aria-label="u" rows={users} columns={[{ id: 'name', header: 'Name' }]} />
)

export function Ok() {
  const [sort, setSort] = useState<DataTableSort<'email' | 'state'> | null>(null)
  const [sel, setSel] = useState(new Map<string, Invite>())
  return (
    <DataTable
      aria-label="i"
      rows={invites}
      rowId={(r) => r.entryId}
      columns={[
        { id: 'email', header: 'E', sortable: true },
        { id: 'state', header: 'S', cell: (r) => r.email },
      ]}
      sort={sort}
      onSortChange={(n) => {
        eq<'email' | 'state'>(n.by)
        setSort(n)
      }}
      selection={sel}
      onSelectionChange={setSel}
      rowLabel={(r) => r.email}
    />
  )
}

export const rich = (
  <DataTable
    aria-label="i"
    rows={invites}
    rowId={(r) => r.entryId}
    density="comfortable"
    error={errorText}
    onRetry={() => {}}
    empty={<span>Nothing</span>}
    footer={<span>Footer</span>}
    onRowClick={(r) => eq<string>(r.entryId)}
    rowActions={(r) => r.email}
    columns={[{ id: 'email', header: 'E', mono: (r) => r.email.length > 1 }]}
  />
)

export const e1 = (
  // @ts-expect-error no id on the row: rowId is required
  <DataTable aria-label="i" rows={invites} columns={[{ id: 'email', header: 'E' }]} />
)
// @ts-expect-error object field needs a cell
export const e2 = <DataTable aria-label="i" rows={users} columns={[{ id: 'tags', header: 'E' }]} />
// @ts-expect-error unknown field needs a cell
export const e3 = <DataTable aria-label="i" rows={users} columns={[{ id: 'nope', header: 'E' }]} />
export const e4 = (
  // @ts-expect-error page needs onPageChange
  <DataTable
    aria-label="i"
    rows={users}
    columns={[{ id: 'name', header: 'E' }]}
    page={{ offset: 0, limit: 1, total: 1 }}
  />
)
export const e5 = (
  <DataTable
    aria-label="i"
    rows={users}
    columns={[{ id: 'name', header: 'E' }]}
    // @ts-expect-error sort by a column that does not exist
    sort={{ by: 'x', direction: 'asc' }}
    onSortChange={() => {}}
  />
)

export const e6 = (
  // @ts-expect-error sort needs onSortChange
  <DataTable aria-label="i" rows={users} columns={[{ id: 'name', header: 'E' }]} sort={null} />
)
export const e7 = (
  // @ts-expect-error selection needs onSelectionChange and rowLabel
  <DataTable
    aria-label="i"
    rows={users}
    columns={[{ id: 'name', header: 'E' }]}
    selection={new Map<string, User>()}
  />
)
export const e9 = (
  // @ts-expect-error selectionLabels needs selection
  <DataTable
    aria-label="i"
    rows={users}
    columns={[{ id: 'name', header: 'E' }]}
    selectionLabels={{ all: 'All', row: String }}
  />
)
// The callbacks see the row type inferred from `rows`, not `any`.
export const e8 = (
  <DataTable
    aria-label="i"
    rows={users}
    columns={[
      {
        id: 'name',
        header: 'E',
        // @ts-expect-error `mono` gets a User
        mono: (r) => r.missing,
        // @ts-expect-error `cell` gets a User
        cell: (r) => r.missing,
      },
    ]}
    // @ts-expect-error `onRowClick` gets a User
    onRowClick={(r) => r.missing}
    // @ts-expect-error `rowActions` gets a User
    rowActions={(r) => r.missing}
  />
)

declare const st: '' | 'approved'
export const s1 = (
  <Select
    value={st}
    options={[
      { value: '', label: 'Any' },
      { value: 'approved', label: 'A' },
    ]}
    onValueChange={(v) => eq<'' | 'approved'>(v)}
  />
)

declare const tab: '' | 'open' | 'closed'
export const t1 = (
  <Tabs
    value={tab}
    items={[
      { value: '', label: 'All' },
      { value: 'open', label: 'Open' },
    ]}
    onValueChange={(v) => eq<'' | 'open' | 'closed'>(v)}
  />
)

// Columns declared apart, both ways
const apart = [
  { id: 'name', header: 'N' },
  { id: 'x', header: 'X', cell: (u) => u.name },
] satisfies readonly DataTableColumn<User>[]
export const a1 = <DataTable aria-label="u" rows={users} columns={apart} />
const wide: DataTableColumn<User>[] = apart
export const a2 = (
  <DataTable
    aria-label="u"
    rows={users}
    columns={wide}
    sort={{ by: 'name', direction: 'asc' }}
    onSortChange={(n) => eq<string>(n.by)}
  />
)

// A host's own generic wrapper
export function Wrapped<Row extends { id: string }>(p: {
  rows: Row[]
  columns: DataTableColumn<Row>[]
}) {
  return <DataTable aria-label="w" rows={p.rows} columns={p.columns} />
}

// A type alias keeps the exported props usable apart from the component.
export type Props<Row> = DataTableProps<Row>

// @ts-expect-error TableHead does not accept className
export const badHead = <TableHead className="x" />
// @ts-expect-error TableBody does not accept style
export const badBody = <TableBody style={{ color: 'red' }} />
// @ts-expect-error Textarea does not accept className
export const badTextarea = <Textarea className="x" />

const CustomIcon = ({ size }: { size?: number }) => <svg width={size} />
export const iconFromLucide: IconSource = Mail
export const iconFromCustom: IconSource = CustomIcon
