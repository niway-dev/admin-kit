// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Mail } from 'lucide-react'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminKitContext } from '../context'
import { createTranslator } from '../i18n'
import { ThemeRoot } from '../theme'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { ConfirmDialog, Dialog, Drawer } from './dialog'
import { Badge, Card, EmptyState, Skeleton } from './display'
import { Icon, ICON_NAMES } from './icon'
import { IconButton } from './icon-button'
import { FormField, Input } from './input'
import { Grid, SidebarItem, SidebarNav, StatTile, Toolbar } from './layout'
import { Select } from './select'
import { Switch } from './switch'
import { Table, TableBody, TableCell, TableHead, TableHeaderCell, TableRow } from './table'
import { Tabs } from './tabs'
import { ToastProvider, useToast } from './toast'
import { Tooltip } from './tooltip'

afterEach(cleanup)

describe('Icon', () => {
  it('draws a named icon in currentColor, hidden from screen readers, with the light stroke', () => {
    const { container } = render(<Icon name="check" size={12} />)
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.getAttribute('stroke')).toBe('currentColor')
    expect(svg.getAttribute('stroke-width')).toBe('1.75')
    expect(svg.getAttribute('width')).toBe('12')
  })

  it('accepts a Lucide component or any structural icon component instead of a name', () => {
    const Custom = (props: { size?: number }) => <svg data-testid="custom" width={props.size} />
    render(
      <>
        <Icon name={Custom} />
        <Icon name={Mail} />
      </>,
    )
    expect(screen.getByTestId('custom')).toBeTruthy()
    expect(screen.getByTestId('custom').getAttribute('width')).toBe('16')
    expect(document.querySelectorAll('svg')).toHaveLength(2)
  })

  it('knows the icons the design uses', () => {
    for (const name of ['check', 'x', 'search', 'send', 'ban', 'user-x', 'inbox', 'key-round']) {
      expect(ICON_NAMES).toContain(name)
    }
  })
})

describe('Button', () => {
  it('shows icons on both sides and defaults to a plain button', () => {
    render(
      <Button iconLeft="check" iconRight="chevron-right">
        Approve
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Approve' })
    expect(button.getAttribute('type')).toBe('button')
    expect(button.querySelectorAll('svg')).toHaveLength(2)
  })

  it('is disabled and busy while loading, and does not fire clicks', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Save' })
    expect(button.getAttribute('aria-busy')).toBe('true')
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('fires on Enter and Space', async () => {
    const onClick = vi.fn()
    render(<Button onClick={onClick}>Go</Button>)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' ')
    expect(onClick).toHaveBeenCalledTimes(2)
  })
})

describe('Tooltip and IconButton', () => {
  it('names an icon button and shows the same label as a tooltip on keyboard focus', async () => {
    render(
      <ThemeRoot>
        <IconButton icon="x" label="Dismiss" />
      </ThemeRoot>,
    )
    const button = screen.getByRole('button', { name: 'Dismiss' })
    await userEvent.tab()
    expect(document.activeElement).toBe(button)
    expect(await screen.findByText('Dismiss', { selector: '[role], div' })).toBeTruthy()
  })

  it('closes the tooltip with Escape', async () => {
    render(
      <ThemeRoot>
        <Tooltip label="More info">
          <button type="button">Info</button>
        </Tooltip>
      </ThemeRoot>,
    )
    await userEvent.tab()
    expect(await screen.findByText('More info')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('More info')).toBeNull())
  })

  it('renders the tooltip inside the themed root, not on document.body', async () => {
    const { container } = render(
      <ThemeRoot theme="dark">
        <Tooltip label="Inside">
          <button type="button">Trigger</button>
        </Tooltip>
      </ThemeRoot>,
    )
    await userEvent.tab()
    const tip = await screen.findByText('Inside')
    expect(container.querySelector('[data-admin-kit]')!.contains(tip)).toBe(true)
  })

  it('toggles aria-pressed when active is given', () => {
    const { rerender } = render(<IconButton icon="eye" label="Show" active={false} />)
    expect(screen.getByRole('button', { name: 'Show' }).getAttribute('aria-pressed')).toBe('false')
    rerender(<IconButton icon="eye" label="Show" active />)
    expect(screen.getByRole('button', { name: 'Show' }).getAttribute('aria-pressed')).toBe('true')
  })
})

describe('Input and FormField', () => {
  it('connects a label, an icon and a hint to the control', () => {
    const { container } = render(<Input label="Search" hint="By email" iconLeft="search" />)
    const input = screen.getByLabelText('Search')
    expect(input.tagName).toBe('INPUT')
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.getByText('By email')).toBeTruthy()
  })

  it('marks the control invalid and shows the error instead of the hint', () => {
    render(<Input label="Email" hint="We never share it" error="Enter a valid email address." />)
    const input = screen.getByLabelText('Email')
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.queryByText('We never share it')).toBeNull()
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
  })

  it('lets a FormField mark the Input inside it invalid', () => {
    render(
      <FormField label="Name" error="Required">
        <Input />
      </FormField>,
    )
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
  })
})

describe('Checkbox and Switch', () => {
  it('toggles a labelled checkbox from the label and from the keyboard', async () => {
    const onCheckedChange = vi.fn()
    render(
      <Checkbox label="Newsletter" description="Once a month" onCheckedChange={onCheckedChange} />,
    )
    await userEvent.click(screen.getByText('Newsletter'))
    expect(onCheckedChange).toHaveBeenLastCalledWith(true, expect.anything())
    screen.getByRole('checkbox', { name: /Newsletter/ }).focus()
    await userEvent.keyboard(' ')
    expect(onCheckedChange).toHaveBeenLastCalledWith(false, expect.anything())
  })

  it('shows a switch with its label and description and flips with Space', async () => {
    function Harness() {
      const [on, setOn] = useState(false)
      return (
        <Switch
          label="Auto-approve"
          description="New requests skip review"
          checked={on}
          onCheckedChange={setOn}
        />
      )
    }
    render(<Harness />)
    const toggle = screen.getByRole('switch', { name: /Auto-approve/ })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText('New requests skip review')).toBeTruthy()
    await userEvent.tab()
    expect(document.activeElement).toBe(toggle)
    await userEvent.keyboard(' ')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-checked')).toBe('false')
  })

  it('does not toggle a disabled switch', async () => {
    const onCheckedChange = vi.fn()
    render(<Switch label="Locked" disabled onCheckedChange={onCheckedChange} />)
    await userEvent.click(screen.getByText('Locked'))
    expect(onCheckedChange).not.toHaveBeenCalled()
  })
})

describe('Tabs', () => {
  it('shows counts and moves between tabs with the arrow keys', async () => {
    function Harness() {
      const [value, setValue] = useState('all')
      return (
        <Tabs
          value={value}
          onValueChange={setValue}
          aria-label="Status"
          items={[
            { value: 'all', label: 'All', count: 87 },
            { value: 'pending', label: 'Pending', count: 12 },
            { value: 'approved', label: 'Approved' },
          ]}
        />
      )
    }
    render(<Harness />)
    const all = screen.getByRole('tab', { name: /All/ })
    expect(within(all).getByText('87')).toBeTruthy()
    expect(all.getAttribute('aria-selected')).toBe('true')
    all.focus()
    await userEvent.keyboard('{ArrowRight}')
    // The arrow moves focus; Enter or Space selects, so a tab that triggers a
    // request is not fired on the way past.
    const pending = screen.getByRole('tab', { name: /Pending/ })
    expect(document.activeElement).toBe(pending)
    expect(pending.getAttribute('aria-selected')).toBe('false')
    await userEvent.keyboard('{Enter}')
    expect(pending.getAttribute('aria-selected')).toBe('true')
  })
})

describe('display', () => {
  it('renders every badge tone, with a dot and an icon', () => {
    const { container } = render(
      <>
        {(['neutral', 'accent', 'positive', 'success', 'warning', 'danger'] as const).map(
          (tone) => (
            <Badge key={tone} tone={tone} dot icon="check">
              {tone}
            </Badge>
          ),
        )}
      </>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(6)
    expect(screen.getByText('success')).toBeTruthy()
  })

  it('draws an empty state with its icon, text and action', () => {
    const { container } = render(
      <EmptyState
        compact
        icon="search-x"
        title="No matches"
        description="Try a broader search"
        action={<Button>Clear</Button>}
      />,
    )
    expect(container.querySelector('svg')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'No matches' })).toBeTruthy()
    expect(screen.getByText('Try a broader search')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy()
  })

  it('hides a skeleton from screen readers and passes card props through', () => {
    const { container } = render(
      <Card role="group" aria-label="Plan" interactive>
        <Skeleton width={40} />
      </Card>,
    )
    expect(screen.getByRole('group', { name: 'Plan' })).toBeTruthy()
    expect(container.querySelector('[aria-hidden="true"]')).toBeTruthy()
  })

  it('makes a stat tile a toggle button when it has a click handler', async () => {
    const onClick = vi.fn()
    render(
      <>
        <StatTile label="Total" value={87} />
        <StatTile label="Pending" value={12} tone="warning" selected onClick={onClick} />
      </>,
    )
    const tile = screen.getByRole('button', { name: /Pending/ })
    expect(tile.getAttribute('aria-pressed')).toBe('true')
    await userEvent.click(tile)
    expect(onClick).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /Total/ })).toBeNull()
  })
})

describe('navigation and toolbar', () => {
  it('marks the current sidebar item, shows its count, and supports links', async () => {
    const onClick = vi.fn()
    render(
      <SidebarNav title="Manage" aria-label="Sections">
        <SidebarItem icon="list-ordered" label="Waitlist" badge={87} active onClick={onClick} />
        <SidebarItem icon="flask-conical" label="Early access" href="#early" />
      </SidebarNav>,
    )
    const current = screen.getByRole('button', { name: /Waitlist/ })
    expect(current.getAttribute('aria-current')).toBe('page')
    expect(within(current).getByText('87')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Early access' }).getAttribute('href')).toBe('#early')
    await userEvent.click(current)
    expect(onClick).toHaveBeenCalled()
    expect(screen.getByRole('navigation', { name: 'Sections' })).toBeTruthy()
  })

  it('floats a labelled toolbar', () => {
    render(
      <Toolbar label="Bulk actions" offset={116}>
        <span>3 selected</span>
        <Button size="sm">Approve</Button>
      </Toolbar>,
    )
    expect(screen.getByRole('toolbar', { name: 'Bulk actions' })).toBeTruthy()
  })

  it('portals a toolbar inside a Card out to the themed root', async () => {
    const { container } = render(
      <ThemeRoot>
        <Card data-testid="card">
          <Toolbar label="Bulk actions">3 selected</Toolbar>
        </Card>
      </ThemeRoot>,
    )
    const toolbar = await screen.findByRole('toolbar', { name: 'Bulk actions' })
    expect(screen.getByTestId('card').contains(toolbar)).toBe(false)
    expect(container.querySelector('[data-admin-kit]')!.contains(toolbar)).toBe(true)
  })

  it('mounts a toolbar child once while the theme root portal appears', async () => {
    const mount = vi.fn()
    function Counter() {
      const [count, setCount] = useState(0)
      useEffect(() => {
        mount()
      }, [])
      return (
        <button type="button" onClick={() => setCount((value) => value + 1)}>
          {count}
        </button>
      )
    }
    render(
      <ThemeRoot>
        <Toolbar label="Bulk actions">
          <Counter />
        </Toolbar>
      </ThemeRoot>,
    )
    const button = await screen.findByRole('button')
    expect(mount).toHaveBeenCalledTimes(1)
    await userEvent.click(button)
    expect(button.textContent).toBe('1')
    expect(mount).toHaveBeenCalledTimes(1)
  })

  it('lets Grid change its minimum column width, 150 by default', () => {
    const { container, rerender } = render(
      <Grid>
        <span>Tile</span>
      </Grid>,
    )
    const grid = container.firstElementChild!
    const defaultMarkup = grid.outerHTML
    rerender(
      <Grid minColumnWidth={150}>
        <span>Tile</span>
      </Grid>,
    )
    expect(grid.outerHTML).toBe(defaultMarkup)
    rerender(
      <Grid minColumnWidth={200}>
        <span>Tile</span>
      </Grid>,
    )
    expect(grid.outerHTML).not.toBe(defaultMarkup)
    expect(grid.outerHTML).toContain('200px')
  })
})

describe('Table', () => {
  it('announces the sort direction and calls onSort', async () => {
    const onSort = vi.fn()
    render(
      <Table>
        <TableHead>
          <TableRow>
            <TableHeaderCell sort="asc" onSort={onSort}>
              Email
            </TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          <TableRow selected interactive>
            <TableCell mono>ada@example.com</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    expect(screen.getByRole('columnheader', { name: 'Email' }).getAttribute('aria-sort')).toBe(
      'ascending',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Email' }))
    expect(onSort).toHaveBeenCalled()
  })

  it('lets a header cell be a row header', () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableHeaderCell scope="row">First</TableHeaderCell>
            <TableCell>Value</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    const rowHeader = screen.getByRole('rowheader', { name: 'First' })
    expect(rowHeader.tagName).toBe('TH')
    expect(rowHeader.getAttribute('scope')).toBe('row')
  })
})

describe('Dialog, ConfirmDialog and Drawer', () => {
  it('renders inside the themed root, traps focus and closes with Escape', async () => {
    function Harness() {
      const [open, setOpen] = useState(true)
      return (
        <ThemeRoot theme="dark">
          <button type="button">Outside</button>
          <Dialog
            open={open}
            onOpenChange={setOpen}
            title="Reject this person?"
            description="They will be notified"
            icon="user-x"
            tone="danger"
            closeLabel="Close"
            footer={<Button>Reject</Button>}
          />
        </ThemeRoot>
      )
    }
    const { container } = render(<Harness />)
    const dialog = await screen.findByRole('dialog', { name: 'Reject this person?' })
    expect(container.querySelector('[data-admin-kit]')!.contains(dialog)).toBe(true)
    expect(dialog.querySelector('svg')).toBeTruthy()
    // Focus moves into the dialog and stays there while tabbing.
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    for (let i = 0; i < 4; i++) {
      await userEvent.tab()
      // Base UI parks focus on a guard at the edge for a tick, then wraps it.
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    }
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes with Escape as soon as it opens', async () => {
    function Harness() {
      const [open, setOpen] = useState(true)
      return (
        <ThemeRoot>
          <Dialog open={open} onOpenChange={setOpen} title="Log contact?" />
        </ThemeRoot>
      )
    }
    render(<Harness />)
    await screen.findByRole('dialog', { name: 'Log contact?' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps a confirm dialog busy until the action settles, then closes it', async () => {
    let resolve: () => void = () => {}
    const onConfirm = vi.fn(() => new Promise<void>((r) => (resolve = r)))
    const onOpenChange = vi.fn()
    render(
      <ThemeRoot>
        <ConfirmDialog
          open
          onOpenChange={onOpenChange}
          title="Revoke access?"
          confirmLabel="Revoke"
          cancelLabel="Cancel"
          tone="danger"
          onConfirm={onConfirm}
        />
      </ThemeRoot>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    expect(onConfirm).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Revoke' }).getAttribute('aria-busy')).toBe('true')
    expect(onOpenChange).not.toHaveBeenCalled()
    await act(async () => resolve())
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('picks an option from a Select inside a Drawer', async () => {
    const onValueChange = vi.fn()
    function Harness() {
      const [value, setValue] = useState('one')
      return (
        <Drawer open onOpenChange={() => {}} title="Pick one">
          <Select
            aria-label="Choice"
            value={value}
            options={[
              { value: 'one', label: 'One' },
              { value: 'two', label: 'Two' },
            ]}
            onValueChange={(next) => {
              setValue(next)
              onValueChange(next)
            }}
          />
        </Drawer>
      )
    }
    render(
      <ThemeRoot>
        <Harness />
      </ThemeRoot>,
    )
    const drawer = await screen.findByRole('dialog', { name: 'Pick one' })
    await userEvent.click(within(drawer).getByRole('combobox', { name: 'Choice' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Two' }))
    expect(onValueChange).toHaveBeenCalledWith('two')
    expect(within(drawer).getByRole('combobox', { name: 'Choice' }).textContent).toContain('Two')
  })

  it('opens a drawer with its title and body, and closes it with the button', async () => {
    const onOpenChange = vi.fn()
    render(
      <ThemeRoot>
        <Drawer
          open
          onOpenChange={onOpenChange}
          title="ada@example.com"
          closeLabel="Close"
          width={480}
        >
          Details
        </Drawer>
      </ThemeRoot>,
    )
    const drawer = await screen.findByRole('dialog', { name: 'ada@example.com' })
    expect(within(drawer).getByText('Details')).toBeTruthy()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything())
  })

  it('keeps a rejected confirm open, re-enables the buttons, alerts, and closes on success', async () => {
    const onOpenChange = vi.fn()
    let attempt = 0
    const onConfirm = vi.fn(async () => {
      attempt++
      if (attempt === 1) throw new Error('The server said no')
    })
    render(
      <ThemeRoot>
        <ConfirmDialog
          open
          onOpenChange={onOpenChange}
          title="Revoke access?"
          confirmLabel="Revoke"
          cancelLabel="Cancel"
          onConfirm={onConfirm}
        />
      </ThemeRoot>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The server said no')
    expect(screen.getByRole('dialog', { name: 'Revoke access?' })).toBeTruthy()
    expect(onOpenChange).not.toHaveBeenCalled()
    const confirm = screen.getByRole('button', { name: 'Revoke' }) as HTMLButtonElement
    const cancel = screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(false)
    expect(cancel.disabled).toBe(false)

    await userEvent.click(confirm)
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('forgets a rejected confirm when the dialog is reopened, even if it failed while closed', async () => {
    let reject: (cause: Error) => void = () => {}
    const onConfirm = () => new Promise<void>((_, fail) => (reject = fail))
    function Harness({ open }: { open: boolean }) {
      return (
        <ThemeRoot>
          <ConfirmDialog
            open={open}
            onOpenChange={() => {}}
            title="Revoke access?"
            confirmLabel="Revoke"
            cancelLabel="Cancel"
            onConfirm={onConfirm}
          />
        </ThemeRoot>
      )
    }
    const { rerender } = render(<Harness open />)
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    rerender(<Harness open={false} />)
    await act(async () => reject(new Error('Too late')))
    rerender(<Harness open />)
    await screen.findByRole('button', { name: 'Revoke' })
    expect(screen.queryByText('Too late')).toBeNull()
  })

  describe('a confirm still in flight when the host closes and reopens', () => {
    type Attempt = { resolve: () => void; reject: (cause: Error) => void }

    function setup() {
      const attempts: Attempt[] = []
      const onOpenChange = vi.fn()
      const onConfirm = () =>
        new Promise<void>((resolve, reject) => attempts.push({ resolve, reject }))
      const view = (open: boolean, instance = 'first') => (
        <ThemeRoot>
          <ConfirmDialog
            key={instance}
            open={open}
            onOpenChange={onOpenChange}
            title="Revoke access?"
            confirmLabel="Revoke"
            cancelLabel="Cancel"
            onConfirm={onConfirm}
          />
        </ThemeRoot>
      )
      return { attempts, onOpenChange, view }
    }

    const revoke = () => screen.getByRole('button', { name: 'Revoke' }) as HTMLButtonElement
    const cancel = () => screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement
    const press = async () => userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))

    async function reopened() {
      const context = setup()
      const { rerender } = render(context.view(true))
      await press()
      rerender(context.view(false))
      rerender(context.view(true))
      await screen.findByRole('button', { name: 'Revoke' })
      return context
    }

    it('reopens idle', async () => {
      await reopened()
      expect(revoke().disabled).toBe(false)
      expect(cancel().disabled).toBe(false)
    })

    it('is not closed by the old attempt succeeding', async () => {
      const { attempts, onOpenChange } = await reopened()
      await act(async () => attempts[0]!.resolve())
      expect(onOpenChange).not.toHaveBeenCalled()
    })

    it('does not show the old attempt failing', async () => {
      const { attempts } = await reopened()
      await act(async () => attempts[0]!.reject(new Error('Old failure')))
      expect(screen.queryByText('Old failure')).toBeNull()
    })

    it('stays busy with its own attempt when the old one settles', async () => {
      const { attempts, onOpenChange } = await reopened()
      await press()
      expect(attempts).toHaveLength(2)
      await act(async () => attempts[0]!.resolve())
      expect(revoke().disabled).toBe(true)
      expect(cancel().disabled).toBe(true)
      expect(onOpenChange).not.toHaveBeenCalled()
      await act(async () => attempts[1]!.resolve())
      expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    })

    it('is not closed by an instance the host has unmounted', async () => {
      const { attempts, onOpenChange, view } = setup()
      const { rerender } = render(view(true))
      await press()
      rerender(view(true, 'second'))
      await act(async () => attempts[0]!.resolve())
      expect(onOpenChange).not.toHaveBeenCalled()
    })
  })

  it('says the request failed when a rejected confirm carries no message', async () => {
    render(
      <ThemeRoot>
        <ConfirmDialog
          open
          onOpenChange={() => {}}
          title="Revoke access?"
          confirmLabel="Revoke"
          cancelLabel="Cancel"
          onConfirm={() => Promise.reject(new Error())}
        />
      </ThemeRoot>,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The request failed')
  })

  it('defaults the close label to the translated common.close for dialogs and drawers', async () => {
    const spanish = {
      client: null,
      locale: 'es' as const,
      t: createTranslator('es'),
    }
    const { unmount } = render(
      <AdminKitContext.Provider value={spanish}>
        <ThemeRoot>
          <Dialog open onOpenChange={() => {}} title="Dialog">
            Body
          </Dialog>
        </ThemeRoot>
      </AdminKitContext.Provider>,
    )
    const dialog = await screen.findByRole('dialog', { name: 'Dialog' })
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toBeTruthy()
    unmount()

    const drawerView = render(
      <AdminKitContext.Provider value={spanish}>
        <ThemeRoot>
          <Drawer open onOpenChange={() => {}} title="Drawer">
            Body
          </Drawer>
        </ThemeRoot>
      </AdminKitContext.Provider>,
    )
    const drawer = await screen.findByRole('dialog', { name: 'Drawer' })
    expect(within(drawer).getByRole('button', { name: 'Cerrar' })).toBeTruthy()
    drawerView.unmount()

    render(
      <AdminKitContext.Provider value={spanish}>
        <ThemeRoot>
          <ConfirmDialog
            open
            onOpenChange={() => {}}
            title="Confirm"
            confirmLabel="OK"
            cancelLabel="Cancel"
            onConfirm={() => {}}
          />
        </ThemeRoot>
      </AdminKitContext.Provider>,
    )
    const confirm = await screen.findByRole('dialog', { name: 'Confirm' })
    expect(within(confirm).getByRole('button', { name: 'Cerrar' })).toBeTruthy()
  })
})

describe('Toast', () => {
  it('announces a toast in its tone and lets the person dismiss it', async () => {
    function Harness() {
      const toast = useToast()
      return (
        <button
          onClick={() =>
            toast({
              tone: 'success',
              title: 'Approved ada@example.com',
              description: 'They can sign in now',
            })
          }
        >
          Fire
        </button>
      )
    }
    render(
      <ThemeRoot>
        <ToastProvider closeLabel="Dismiss">
          <Harness />
        </ToastProvider>
      </ThemeRoot>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Fire' }))
    expect(await screen.findByText('Approved ada@example.com')).toBeTruthy()
    expect(screen.getByText('They can sign in now')).toBeTruthy()
    // Base UI keeps the close button out of the accessibility tree until the
    // viewport is expanded, so it is found with `hidden`.
    await userEvent.click(screen.getByLabelText('Dismiss'))
    await waitFor(() => expect(screen.queryByText('Approved ada@example.com')).toBeNull())
  })

  it('returns the same toast function across renders', () => {
    let seen: ReturnType<typeof useToast> | null = null
    function Harness({ n }: { n: number }) {
      const toast = useToast()
      seen = toast
      return <span>{n}</span>
    }
    const { rerender } = render(
      <ThemeRoot>
        <ToastProvider closeLabel="Dismiss">
          <Harness n={1} />
        </ToastProvider>
      </ThemeRoot>,
    )
    const first = seen
    expect(first).toBeTypeOf('function')
    rerender(
      <ThemeRoot>
        <ToastProvider closeLabel="Dismiss">
          <Harness n={2} />
        </ToastProvider>
      </ThemeRoot>,
    )
    expect(seen).toBe(first)
  })
})
