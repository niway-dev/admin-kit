// Compile-time uses of the public module the way a host composes it;
// `check-types` is the test. The generics themselves are covered next to each
// primitive (`data-table.types.tsx`).
import {
  DataTable,
  type DataTableColumn,
  type DataTableProps,
  type TableCellProps,
  TableCell,
  Tabs,
  type TabsProps,
} from './public'

type Invite = { id: string; email: string }
declare const invites: Invite[]
const eq = <T,>(v: T) => v
const columns: DataTableColumn<Invite>[] = [{ id: 'email', header: 'E' }]

export const named = (
  <DataTable
    aria-label="i"
    rows={invites}
    columns={columns}
    selection={new Map<string, Invite>()}
    onSelectionChange={(next) => eq<Map<string, Invite>>(next)}
    rowLabel={(row) => row.email}
    selectionLabels={{ row: (label) => `Pick ${label}` }}
  />
)

// A host's own wrapper keeps the row type and every pairing rule. It takes
// `DataTableProps` whole: `Omit` would merge the paired props (`sort` with
// `onSortChange`) into optional ones that no longer type-check.
export function HostTable<Row extends { id: string }>(props: DataTableProps<Row>) {
  return <DataTable {...props} empty={props.empty ?? 'No rows'} />
}
export const hosted = (
  <HostTable
    aria-label="h"
    rows={invites}
    columns={[{ id: 'email', header: 'E', cell: (row) => eq<string>(row.email) }]}
  />
)
export const halfWired = (
  // @ts-expect-error the wrapper still wants `onPageChange` with `page`
  <HostTable
    aria-label="h"
    rows={invites}
    columns={[{ id: 'email', header: 'E' }]}
    page={{ offset: 0, limit: 1, total: 1 }}
  />
)

// A part with a host's own default, over the part's exported props.
export const Email = (props: TableCellProps) => <TableCell mono {...props} />

declare const tabs: TabsProps<'all' | 'sent'>
export const t1 = <Tabs {...tabs} onValueChange={(v) => eq<'all' | 'sent'>(v)} />
