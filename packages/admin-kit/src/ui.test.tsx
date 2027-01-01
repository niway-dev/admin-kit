// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminPanel } from 'niway-admin-kit/admin'
import type { AdminKitClient } from 'niway-admin-kit/client'
import * as ui from 'niway-admin-kit/ui'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

// These render the *built* `./admin` and `./ui` entries together. If the bundler
// ever gave the two their own copy of a React context, the panel's theme,
// locale and toasts would silently stop reaching the host's section.
// They run after `bun run build`.
const css = readFileSync(join(import.meta.dirname, '..', 'dist', 'admin.css'), 'utf8')

afterEach(cleanup)

// No add-on installed: the host section is the whole panel.
const client = {} as AdminKitClient

type Invite = { id: string; email: string; sentAt: number }
const invites: Invite[] = [
  { id: '1', email: 'ada@example.com', sentAt: 1 },
  { id: '2', email: 'alan@example.com', sentAt: 2 },
]

/** One of everything `./ui` draws, so the class check below sees all of it. */
function InvitesSection() {
  const toast = ui.useToast()
  const [dialog, setDialog] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [sort, setSort] = useState<ui.DataTableSort<'email' | 'sentAt'> | null>(null)
  const [selection, setSelection] = useState(new Map<string, Invite>())
  const [offset, setOffset] = useState(0)
  const [tab, setTab] = useState<'all' | 'sent'>('all')
  const [status, setStatus] = useState<'any' | 'open'>('any')
  return (
    <ui.PanelContent>
      <ui.SectionHeader title="Invites" meta="Two people" />
      <ui.FilterBar>
        <ui.FilterField width={200}>
          <ui.Input aria-label="Search" iconLeft="search" suffix="@" mono />
        </ui.FilterField>
        <ui.Select
          aria-label="Status"
          value={status}
          options={[
            { value: 'any', label: 'Any' },
            { value: 'open', label: 'Open' },
          ]}
          onValueChange={setStatus}
        />
        <ui.FilterSpacer />
        <ui.FilterText>2 results</ui.FilterText>
      </ui.FilterBar>
      <ui.ButtonRow>
        <ui.Button variant="primary" iconLeft="plus" onClick={() => setDialog(true)}>
          New invite
        </ui.Button>
        <ui.Button onClick={() => setConfirm(true)}>Revoke all</ui.Button>
        <ui.Button variant="ghost" onClick={() => setDrawer(true)}>
          Details
        </ui.Button>
        <ui.Button onClick={() => toast({ tone: 'success', title: 'Invite sent' })}>Send</ui.Button>
        <ui.IconButton icon="log-out" label="Leave" />
      </ui.ButtonRow>
      <ui.Tabs
        aria-label="Kind"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: 'all', label: 'All', count: 2 },
          { value: 'sent', label: 'Sent' },
        ]}
      >
        <ui.TabPanel value="all">All invites</ui.TabPanel>
      </ui.Tabs>
      <ui.DataTable
        aria-label="Invites"
        rows={invites}
        columns={[
          { id: 'email', header: 'Email', sortable: true },
          { id: 'sentAt', header: 'Sent', sortable: true, mono: true, muted: true },
        ]}
        sort={sort}
        onSortChange={setSort}
        page={{ offset, limit: 2, total: 5 }}
        onPageChange={setOffset}
        selection={selection}
        onSelectionChange={setSelection}
        rowLabel={(row) => row.email}
        density="comfortable"
        onRowClick={() => {}}
        rowActions={(row) => <ui.IconButton icon="trash-2" label={`Delete ${row.email}`} />}
      />
      <ui.DataTable aria-label="Loading" rows={null} columns={[{ id: 'id', header: 'Id' }]} />
      <ui.DataTable
        aria-label="Broken"
        rows={invites}
        columns={[{ id: 'id', header: 'Id' }]}
        error="The list could not be read"
        onRetry={() => {}}
      />
      <ui.Table aria-label="Own parts" footer={<ui.Text small>Footer</ui.Text>}>
        <ui.TableHead>
          <ui.TableRow>
            <ui.TableHeaderCell sort="asc" onSort={() => {}}>
              Name
            </ui.TableHeaderCell>
            <ui.TableHeaderCell>
              <ui.VisuallyHidden>Actions</ui.VisuallyHidden>
            </ui.TableHeaderCell>
          </ui.TableRow>
        </ui.TableHead>
        <ui.TableBody>
          <ui.TableRow selected interactive>
            <ui.TableCell mono>
              <ui.UserCell
                name={
                  <ui.Truncate maxWidth={200} title="Ada Lovelace">
                    Ada Lovelace
                  </ui.Truncate>
                }
                email="ada@example.com"
              />
            </ui.TableCell>
            <ui.TableCell muted tall>
              <ui.RowActions>
                <ui.IconButton icon="eye" label="View" />
              </ui.RowActions>
            </ui.TableCell>
          </ui.TableRow>
        </ui.TableBody>
      </ui.Table>
      <ui.TablePagination page={{ offset: 0, limit: 2, total: 5 }} onPageChange={() => {}} />
      <ui.TableSkeleton label="Loading more" />
      <ui.Stack gap="lg">
        <ui.Cluster justify="between">
          <ui.Badge tone="positive" dot>
            Accepted
          </ui.Badge>
          <ui.Heading level={3}>Heading</ui.Heading>
        </ui.Cluster>
        <ui.Grid minColumnWidth={180}>
          <ui.Card elevated>
            <ui.Padded>
              <ui.FieldRow label="Email" mono>
                ada@example.com
              </ui.FieldRow>
            </ui.Padded>
          </ui.Card>
          <ui.EmptyState title="Nothing here" compact />
        </ui.Grid>
        <ui.CodeBlock>invite()</ui.CodeBlock>
        <ui.FormStack>
          <ui.FormField label="Note" hint="Optional">
            <ui.Textarea />
          </ui.FormField>
          <ui.FormField label="Email" error="Required">
            <ui.Input />
          </ui.FormField>
          <ui.Checkbox label="Send copy" defaultChecked />
          <ui.Switch label="Enabled" defaultChecked />
        </ui.FormStack>
      </ui.Stack>
      <ui.TileRow wide>
        <ui.StatTile label="Total" value={2} tone="accent" />
        <ui.StatTile label="Open" value={1} onClick={() => {}} selected />
      </ui.TileRow>
      <ui.ActionBanner title="Invite people" description="Share the link" tone="accent" />
      <ui.CopyField label="Sign-up link" value="https://example.com/join" mono />
      <ui.EntityList aria-label="People">
        <ui.EntityRow
          leading={<ui.Avatar name="Ada Lovelace" />}
          title="Ada Lovelace"
          subtitle="ada@example.com"
          badge={<ui.Badge>Active</ui.Badge>}
          meta={<ui.Meter value={1} max={4} label="Seats" detail="1 of 4" compact />}
          actions={
            <ui.ActionMenu
              label="Actions for Ada"
              items={[
                { id: 'view', label: 'View', icon: 'eye', onSelect: () => {} },
                { id: 'remove', label: 'Remove', tone: 'danger', onSelect: () => {} },
              ]}
            />
          }
          onClick={() => {}}
          selected
        />
      </ui.EntityList>
      <ui.EntityList loading>{null}</ui.EntityList>
      <ui.Toolbar label="Bulk actions">
        <ui.ToolbarCount count={selection.size} label="selected" />
        <ui.ToolbarSeparator />
        <ui.Button size="sm">Resend</ui.Button>
      </ui.Toolbar>
      <ui.Dialog open={dialog} onOpenChange={setDialog} title="New invite" icon="mail">
        <ui.Input aria-label="Invitee" />
      </ui.Dialog>
      <ui.ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Revoke all invites?"
        confirmLabel="Revoke"
        cancelLabel="Keep"
        tone="danger"
        onConfirm={() => {}}
      />
      <ui.Drawer open={drawer} onOpenChange={setDrawer} title="Invite detail">
        <ui.DrawerBody>Detail</ui.DrawerBody>
      </ui.Drawer>
    </ui.PanelContent>
  )
}

function renderPanel() {
  const result = render(
    <AdminPanel
      client={client}
      locale="es"
      sections={[{ id: 'invites', title: 'Invites', render: () => <InvitesSection /> }]}
    />,
  )
  const root = result.baseElement.querySelector<HTMLElement>('[data-admin-kit]')!
  return { ...result, root }
}

/** Every kit class on the page that `admin.css` has no rule for. */
function unstyled(element: Element): string[] {
  const used = new Set(
    [element, ...element.querySelectorAll('*')].flatMap((node) =>
      [...node.classList].filter((name) => name.startsWith('ak-')),
    ),
  )
  expect(used.size).toBeGreaterThan(20)
  return [...used].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css))
}

describe('the built ./ui inside the built AdminPanel', () => {
  it('exports exactly the public list', () => {
    expect(Object.keys(ui).toSorted()).toEqual(
      [
        'ActionBanner',
        'ActionMenu',
        'Avatar',
        'Badge',
        'CopyField',
        'EntityList',
        'EntityRow',
        'Meter',
        'StatTile',
        'TileRow',
        'Button',
        'ButtonRow',
        'Card',
        'Checkbox',
        'Cluster',
        'CodeBlock',
        'ConfirmDialog',
        'DataTable',
        'Dialog',
        'Drawer',
        'DrawerBody',
        'EmptyState',
        'FieldRow',
        'FilterBar',
        'FilterField',
        'FilterSpacer',
        'FilterText',
        'FormField',
        'FormStack',
        'Grid',
        'Heading',
        'IconButton',
        'Input',
        'Padded',
        'PanelContent',
        'RowActions',
        'SectionHeader',
        'Select',
        'Stack',
        'Switch',
        'TabPanel',
        'Table',
        'TableBody',
        'TableCell',
        'TableHead',
        'TableHeaderCell',
        'TablePagination',
        'TableRow',
        'TableSkeleton',
        'Tabs',
        'Text',
        'Textarea',
        'Toolbar',
        'ToolbarCount',
        'ToolbarSeparator',
        'Truncate',
        'UserCell',
        'VisuallyHidden',
        'useToast',
      ].toSorted(),
    )
  })

  it('mounts a dialog inside the panel root, where the theme is', async () => {
    const { root } = renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'New invite' }))
    const dialog = await screen.findByRole('dialog', { name: 'New invite' })
    expect(root.contains(dialog)).toBe(true)
    // The close button's name is the panel's locale, not the English fallback.
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toBeDefined()
  })

  it('mounts an action menu inside the panel root, where the theme is', async () => {
    const { root } = renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Ada' }))
    expect(root.contains(await screen.findByRole('menu'))).toBe(true)
  })

  it('translates DataTable with the panel locale', async () => {
    renderPanel()
    const table = await screen.findByRole('table', { name: 'Invites' })
    expect(
      within(table).getByRole('checkbox', { name: 'Seleccionar todas las filas de esta página' }),
    ).toBeDefined()
    expect(
      within(table).getByRole('checkbox', { name: 'Seleccionar ada@example.com' }),
    ).toBeDefined()
    // The DataTable's own pager and the one the section draws by itself.
    expect(screen.getAllByText('1–2 de 5')).toHaveLength(2)
  })

  it('shows a toast from useToast inside the panel root', async () => {
    const { root } = renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Send' }))
    expect(await within(root).findByText('Invite sent')).toBeDefined()
  })

  it('has a rule in admin.css for every class it draws', async () => {
    const { root } = renderPanel()
    await screen.findByRole('table', { name: 'Invites' })
    expect(unstyled(root)).toEqual([])
    for (const name of ['New invite', 'Revoke all', 'Details']) {
      await userEvent.click(screen.getByRole('button', { name }))
      expect(unstyled((await screen.findByRole('dialog')).parentElement!)).toEqual([])
      await userEvent.keyboard('{Escape}')
    }
    await userEvent.click(screen.getByRole('combobox', { name: 'Status' }))
    expect(unstyled((await screen.findByRole('listbox')).parentElement!)).toEqual([])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Ada' }))
    expect(unstyled((await screen.findByRole('menu')).parentElement!)).toEqual([])
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(unstyled(root)).toEqual([])
  })
})
