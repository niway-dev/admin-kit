// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminKitContext } from '../context'
import { createTranslator } from '../i18n'
import { ThemeRoot } from '../theme'
import { DataTable, type DataTableSort } from './data-table'
import { Dialog } from './dialog'
import { TablePagination } from './table'

afterEach(cleanup)

type Person = { id: string; name: string; age: number; note: string | null }

const ada: Person = { id: 'p1', name: 'Ada', age: 36, note: null }
const grace: Person = { id: 'p2', name: 'Grace', age: 85, note: 'Pioneer' }
const people = [ada, grace]
const columns = [
  { id: 'name', header: 'Name' },
  { id: 'age', header: 'Age' },
] as const

const spanish = {
  client: null,
  locale: 'es' as const,
  t: createTranslator('es'),
}

describe('DataTable', () => {
  it('renders a minimal table from the row fields and dashes empty values', () => {
    render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={[...columns, { id: 'note', header: 'Note' }]}
      />,
    )
    expect(screen.getByRole('table', { name: 'People' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(3)
    const adasRow = screen.getByText('Ada').closest('tr')!
    expect(within(adasRow).getByText('36')).toBeTruthy()
    expect(within(adasRow).getByText('—')).toBeTruthy()
  })

  it('uses a custom cell, and mono and muted as values or row predicates', () => {
    const { container } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={[
          { id: 'name', header: 'Name', mono: (row) => row.name === 'Ada' },
          { id: 'age', header: 'Age', muted: true },
          { id: 'summary', header: 'Summary', cell: (row) => `${row.name}:${row.age}` },
        ]}
      />,
    )
    const body = container.querySelector('tbody')!
    const rows = [...body.querySelectorAll('tr')]
    const firstCells = [...rows[0]!.querySelectorAll('td')]
    const secondCells = [...rows[1]!.querySelectorAll('td')]
    expect(firstCells[0]!.className).not.toBe(secondCells[0]!.className)
    expect(within(rows[0]!).getByText('Ada:36')).toBeTruthy()
    expect(within(rows[1]!).getByText('Grace:85')).toBeTruthy()
  })

  it('uses 56px cells only with density comfortable', () => {
    const { container, rerender } = render(
      <DataTable aria-label="People" rows={people} columns={columns} />,
    )
    const normal = container.querySelector('tbody td')!.className
    rerender(
      <DataTable aria-label="People" rows={people} columns={columns} density="comfortable" />,
    )
    const comfortable = container.querySelector('tbody td')!.className
    expect(comfortable).not.toBe(normal)
  })

  it('cycles sort from inactive to asc, then desc, only on sortable columns with a handler', async () => {
    const onSortChange = vi.fn()
    function Harness() {
      const [sort, setSort] = useState<DataTableSort<'name' | 'age'> | null>(null)
      return (
        <DataTable
          aria-label="People"
          rows={people}
          columns={[
            { id: 'name', header: 'Name', sortable: true },
            { id: 'age', header: 'Age' },
          ]}
          sort={sort}
          onSortChange={(next) => {
            onSortChange(next)
            setSort(next)
          }}
        />
      )
    }
    render(<Harness />)
    const nameHeader = () => screen.getByRole('columnheader', { name: /Name/ })
    expect(nameHeader().getAttribute('aria-sort')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'name', direction: 'asc' })
    expect(nameHeader().getAttribute('aria-sort')).toBe('ascending')

    await userEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'name', direction: 'desc' })
    expect(nameHeader().getAttribute('aria-sort')).toBe('descending')

    await userEvent.click(screen.getByRole('button', { name: 'Name' }))
    expect(onSortChange).toHaveBeenLastCalledWith({ by: 'name', direction: 'asc' })

    expect(screen.queryByRole('button', { name: 'Age' })).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Age' })).toBeTruthy()
  })

  it('does not make a sortable header a button without onSortChange', () => {
    render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={[{ id: 'name', header: 'Name', sortable: true }]}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Name' })).toBeNull()
  })

  it('shows the pager, calls onPageChange and replaces it with a custom footer', async () => {
    const onPageChange = vi.fn()
    const { rerender } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        page={{ offset: 25, limit: 25, total: 100 }}
        onPageChange={onPageChange}
      />,
    )
    expect(screen.getByText('26–50 of 100')).toBeTruthy()
    expect(screen.getByText('Page 2 of 4')).toBeTruthy()
    const previous = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect(previous.disabled).toBe(false)
    expect(next.disabled).toBe(false)
    await userEvent.click(next)
    expect(onPageChange).toHaveBeenLastCalledWith(50)
    await userEvent.click(previous)
    expect(onPageChange).toHaveBeenLastCalledWith(0)

    rerender(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        page={{ offset: 0, limit: 25, total: 100 }}
        onPageChange={onPageChange}
        footer={<span>Custom footer</span>}
      />,
    )
    expect(screen.getByText('Custom footer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull()
  })

  it('keeps the pager on an empty page past the start and never prints a reversed range', async () => {
    const onPageChange = vi.fn()
    render(
      <DataTable
        aria-label="People"
        rows={[]}
        columns={columns}
        empty={<span>No matches</span>}
        page={{ offset: 25, limit: 25, total: 25 }}
        onPageChange={onPageChange}
      />,
    )
    expect(screen.getByText('No matches')).toBeTruthy()
    expect(screen.getByText('0 of 0')).toBeTruthy()
    expect(screen.queryByText(/26–25/)).toBeNull()
    const previous = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement
    expect(previous.disabled).toBe(false)
    expect(next.disabled).toBe(true)
    expect(screen.getByText('Page 1 of 1')).toBeTruthy()
    await userEvent.click(previous)
    expect(onPageChange).toHaveBeenLastCalledWith(0)
  })

  it('selects all rows on the page, keeps other pages, and is indeterminate on a partial selection', async () => {
    const onSelectionChange = vi.fn()
    const other: Person = { id: 'p9', name: 'Linus', age: 55, note: null }
    const { rerender } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        selection={
          new Map([
            ['p1', ada],
            ['p9', other],
          ])
        }
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.name}
      />,
    )
    const header = () => screen.getByRole('checkbox', { name: 'Select all rows on this page' })
    expect(header().getAttribute('aria-checked')).toBe('mixed')
    expect(screen.getByRole('checkbox', { name: 'Select Ada' }).getAttribute('aria-checked')).toBe(
      'true',
    )
    expect(
      screen.getByRole('checkbox', { name: 'Select Grace' }).getAttribute('aria-checked'),
    ).toBe('false')

    await userEvent.click(header())
    const selectedAll = onSelectionChange.mock.calls[0]![0] as Map<string, Person>
    expect([...selectedAll.keys()].toSorted()).toEqual(['p1', 'p2', 'p9'])

    rerender(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        selection={selectedAll}
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.name}
      />,
    )
    expect(header().getAttribute('aria-checked')).toBe('true')
    await userEvent.click(header())
    const clearedPage = onSelectionChange.mock.calls[1]![0] as Map<string, Person>
    expect([...clearedPage.keys()]).toEqual(['p9'])

    rerender(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        selection={new Map()}
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.name}
      />,
    )
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Grace' }))
    const one = onSelectionChange.mock.calls[2]![0] as Map<string, Person>
    expect([...one.entries()]).toEqual([['p2', grace]])
  })

  it('disables select-all when there are no rows and supports a custom rowId', async () => {
    const onSelectionChange = vi.fn()
    type Invite = { entryId: string; email: string }
    const invite: Invite = { entryId: 'e1', email: 'ada@example.com' }
    const { rerender } = render(
      <DataTable
        aria-label="Invites"
        rows={[invite]}
        rowId={(row) => row.entryId}
        columns={[{ id: 'email', header: 'Email' }]}
        selection={new Map([['e1', invite]])}
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.email}
      />,
    )
    expect(
      screen
        .getByRole('checkbox', { name: 'Select all rows on this page' })
        .getAttribute('aria-checked'),
    ).toBe('true')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select ada@example.com' }))
    expect([...(onSelectionChange.mock.calls[0]![0] as Map<string, Invite>).keys()]).toEqual([])

    rerender(
      <DataTable
        aria-label="Invites"
        rows={[]}
        rowId={(row) => row.entryId}
        columns={[{ id: 'email', header: 'Email' }]}
        selection={new Map()}
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.email}
      />,
    )
    const disabled = screen.getByRole('checkbox', { name: 'Select all rows on this page' })
    expect(
      disabled.getAttribute('aria-disabled') === 'true' || disabled.hasAttribute('disabled'),
    ).toBe(true)
  })

  it('lets the error win over rows, alerts, and shows Retry only with onRetry', async () => {
    const onRetry = vi.fn()
    const { rerender } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        error="Server is down"
        onRetry={onRetry}
      />,
    )
    expect(screen.queryByRole('table')).toBeNull()
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('Server is down')
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <DataTable
        aria-label="People"
        rows={null as Person[] | null}
        columns={columns}
        error="Still down"
      />,
    )
    expect(screen.getByRole('alert').textContent).toContain('Still down')
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('shows a skeleton while rows are null', () => {
    render(<DataTable aria-label="People" rows={null as Person[] | null} columns={columns} />)
    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-busy')).toBe('true')
    expect(status.getAttribute('aria-label')).toBe('Loading…')
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('renders the empty slot in a full-width cell', () => {
    render(
      <DataTable
        aria-label="People"
        rows={[]}
        columns={columns}
        empty={<span>Nobody here</span>}
        rowActions={() => <button type="button">Manage</button>}
        selection={new Map()}
        onSelectionChange={() => {}}
        rowLabel={(row) => row.name}
      />,
    )
    const cell = screen.getByText('Nobody here').closest('td')!
    expect(cell.getAttribute('colspan')).toBe('4')
  })

  it.each([false, true, '', null, undefined])(
    'adds no row for an empty slot that renders nothing: %j',
    (empty) => {
      const { container } = render(
        <DataTable aria-label="People" rows={[]} columns={columns} empty={empty} />,
      )
      expect(container.querySelectorAll('tbody tr')).toHaveLength(0)
    },
  )

  it.each([false, true, '', null, undefined])(
    'keeps the pager for a footer that renders nothing: %j',
    (footer) => {
      render(
        <DataTable
          aria-label="People"
          rows={[]}
          columns={columns}
          footer={footer}
          page={{ offset: 10, limit: 10, total: 25 }}
          onPageChange={vi.fn()}
        />,
      )
      expect(screen.getByRole('button', { name: 'Previous' })).toBeTruthy()
    },
  )

  it('renders a zero given as the empty slot', () => {
    render(<DataTable aria-label="People" rows={[]} columns={columns} empty={0} />)
    expect(screen.getByRole('cell').textContent).toBe('0')
  })

  it('makes rows clickable and keyboard-openable only with onRowClick', async () => {
    const onRowClick = vi.fn()
    const { rerender } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        onRowClick={onRowClick}
        rowActions={(row) => (
          <button type="button" onClick={() => undefined}>
            Manage {row.name}
          </button>
        )}
      />,
    )
    const row = screen.getByText('Ada').closest('tr')!
    expect(row.getAttribute('tabindex')).toBe('0')

    await userEvent.click(screen.getByText('Ada'))
    expect(onRowClick).toHaveBeenLastCalledWith(ada)
    expect(onRowClick).toHaveBeenCalledTimes(1)

    await userEvent.click(screen.getByRole('button', { name: 'Manage Ada' }))
    expect(onRowClick).toHaveBeenCalledTimes(1)

    row.focus()
    await userEvent.keyboard('{Enter}')
    expect(onRowClick).toHaveBeenCalledTimes(2)
    expect(onRowClick).toHaveBeenLastCalledWith(ada)

    const interactiveClass = row.className
    rerender(<DataTable aria-label="People" rows={people} columns={columns} />)
    const plainRow = screen.getByText('Ada').closest('tr')!
    expect(plainRow.getAttribute('tabindex')).toBeNull()
    expect(plainRow.className).not.toBe(interactiveClass)
  })

  it('ignores row clicks from links, inputs and checkboxes inside a cell', async () => {
    const onRowClick = vi.fn()
    const onSelectionChange = vi.fn()
    render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={[
          { id: 'name', header: 'Name' },
          {
            id: 'controls',
            header: 'Controls',
            cell: () => (
              <>
                <a href="#view" onClick={(event) => event.preventDefault()}>
                  View
                </a>
                <input aria-label="Inline note" />
              </>
            ),
          },
        ]}
        selection={new Map()}
        onSelectionChange={onSelectionChange}
        rowLabel={(row) => row.name}
        onRowClick={onRowClick}
      />,
    )
    await userEvent.click(screen.getAllByRole('link', { name: 'View' })[0]!)
    await userEvent.click(screen.getAllByRole('textbox', { name: 'Inline note' })[0]!)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ada' }))
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
    expect(onRowClick).not.toHaveBeenCalled()
    await userEvent.click(screen.getByText('Ada'))
    expect(onRowClick).toHaveBeenCalledTimes(1)
  })

  it('does not open the row from the padding of the selection and actions cells', async () => {
    const onRowClick = vi.fn()
    const { container } = render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        selection={new Map()}
        onSelectionChange={() => {}}
        rowLabel={(row) => row.name}
        rowActions={() => <span>Menu</span>}
        onRowClick={onRowClick}
      />,
    )
    const cells = [...container.querySelectorAll('tbody tr:first-child td')]
    await userEvent.click(cells[0]!)
    await userEvent.click(cells.at(-1)!)
    expect(onRowClick).not.toHaveBeenCalled()
    await userEvent.click(cells[1]!)
    expect(onRowClick).toHaveBeenCalledTimes(1)
  })

  it('ignores clicks that bubble out of a dialog rendered by a cell', async () => {
    const onRowClick = vi.fn()
    render(
      <ThemeRoot>
        <DataTable
          aria-label="People"
          rows={[ada]}
          columns={[
            {
              id: 'menu',
              header: 'Menu',
              cell: () => (
                <Dialog open onOpenChange={() => {}} title="Details">
                  <p>Popup text</p>
                </Dialog>
              ),
            },
          ]}
          onRowClick={onRowClick}
        />
      </ThemeRoot>,
    )
    await userEvent.click(await screen.findByText('Popup text'))
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('still opens rows when an ancestor of the table is itself a control', async () => {
    const onRowClick = vi.fn()
    render(
      <div role="option" aria-selected="false">
        <DataTable aria-label="People" rows={people} columns={columns} onRowClick={onRowClick} />
      </div>,
    )
    await userEvent.click(screen.getByText('Ada'))
    expect(onRowClick).toHaveBeenCalledWith(ada)
  })

  it('ignores clicks on controls known only by their role', async () => {
    const onRowClick = vi.fn()
    const roles = ['combobox', 'radio', 'slider', 'menuitemcheckbox', 'textbox']
    render(
      <DataTable
        aria-label="People"
        rows={[ada]}
        columns={[
          {
            id: 'controls',
            header: 'Controls',
            cell: () =>
              roles.map((role) => (
                <span key={role} role={role}>
                  {role}
                </span>
              )),
          },
        ]}
        onRowClick={onRowClick}
      />,
    )
    for (const role of roles) await userEvent.click(screen.getByText(role))
    expect(onRowClick).not.toHaveBeenCalled()
  })

  it('shows no pager for an empty first page', () => {
    render(
      <DataTable
        aria-label="People"
        rows={[]}
        columns={columns}
        page={{ offset: 0, limit: 25, total: 0 }}
        onPageChange={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull()
    expect(screen.queryByText('0 of 0')).toBeNull()
  })

  it('renders the actions column and uses the Spanish strings', () => {
    render(
      <AdminKitContext.Provider value={spanish}>
        <DataTable
          aria-label="People"
          rows={people}
          columns={columns}
          selection={new Map()}
          onSelectionChange={() => {}}
          rowLabel={(row) => row.name}
          rowActions={() => <button type="button">Gestionar</button>}
        />
      </AdminKitContext.Provider>,
    )
    expect(screen.getByRole('columnheader', { name: 'Acciones' })).toBeTruthy()
    expect(
      screen.getByRole('checkbox', { name: 'Seleccionar todas las filas de esta página' }),
    ).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Seleccionar Ada' })).toBeTruthy()
  })
})

describe('DataTable selectionLabels', () => {
  it('replaces both checkbox names, giving each row its rowLabel', () => {
    render(
      <DataTable
        aria-label="People"
        rows={people}
        columns={columns}
        selection={new Map<string, Person>()}
        onSelectionChange={() => {}}
        rowLabel={(row) => row.name}
        selectionLabels={{ all: 'Select everyone', row: (name) => `Pick ${name}` }}
      />,
    )
    expect(screen.getByRole('checkbox', { name: 'Select everyone' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Pick Ada' })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: 'Pick Grace' })).toBeTruthy()
  })

  it.each([
    [{ all: 'Select everyone' }, 'Select everyone', 'Seleccionar Ada'],
    [
      { row: (name: string) => `Pick ${name}` },
      'Seleccionar todas las filas de esta página',
      'Pick Ada',
    ],
  ])('keeps the translated name for the label not given (%#)', (selectionLabels, all, row) => {
    render(
      <AdminKitContext.Provider value={spanish}>
        <DataTable
          aria-label="People"
          rows={people}
          columns={columns}
          selection={new Map<string, Person>()}
          onSelectionChange={() => {}}
          rowLabel={(person) => person.name}
          selectionLabels={selectionLabels}
        />
      </AdminKitContext.Provider>,
    )
    expect(screen.getByRole('checkbox', { name: all })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: row })).toBeTruthy()
  })
})

describe('TablePagination', () => {
  it('renders the range and disables the buttons at the ends', async () => {
    const onPageChange = vi.fn()
    const { rerender } = render(
      <TablePagination page={{ offset: 0, limit: 10, total: 25 }} onPageChange={onPageChange} />,
    )
    expect(screen.getByText('1–10 of 25')).toBeTruthy()
    expect(screen.getByText('Page 1 of 3')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onPageChange).toHaveBeenLastCalledWith(10)

    rerender(
      <TablePagination page={{ offset: 20, limit: 10, total: 25 }} onPageChange={onPageChange} />,
    )
    expect(screen.getByText('21–25 of 25')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it.each([0, -5, Number.NaN])('offers no paging for a limit of %d', async (limit) => {
    const onPageChange = vi.fn()
    const { container } = render(
      <TablePagination page={{ offset: 10, limit, total: 25 }} onPageChange={onPageChange} />,
    )
    expect(container.textContent).not.toMatch(/NaN|Infinity/)
    expect(screen.getByText('0 of 0')).toBeTruthy()
    expect(screen.getByText('Page 1 of 1')).toBeTruthy()
    for (const name of ['Previous', 'Next']) {
      const button = screen.getByRole('button', { name }) as HTMLButtonElement
      expect(button.disabled).toBe(true)
      await userEvent.click(button)
    }
    expect(onPageChange).not.toHaveBeenCalled()
  })

  it.each([
    { total: 5, offset: 20, expected: 0 },
    { total: 15, offset: 30, expected: 10 },
  ])('goes back to the last page with rows from offset $offset of $total', async (given) => {
    const onPageChange = vi.fn()
    render(
      <TablePagination
        page={{ offset: given.offset, limit: 10, total: given.total }}
        onPageChange={onPageChange}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Previous' }))
    expect(onPageChange).toHaveBeenCalledWith(given.expected)
  })

  it('shows the empty range when the offset is past the end', () => {
    render(<TablePagination page={{ offset: 30, limit: 10, total: 25 }} onPageChange={() => {}} />)
    expect(screen.getByText('0 of 0')).toBeTruthy()
  })
})
