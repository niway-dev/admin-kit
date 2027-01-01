/**
 * A host section built from `niway-admin-kit/ui`, with fake data kept in the
 * browser. "Show" switches between the states a `DataTable` has; a real section
 * gets them from its own requests, and each of those endpoints must check that
 * the caller is an admin.
 */
import {
  Badge,
  type BadgeTone,
  Button,
  ConfirmDialog,
  DataTable,
  type DataTableSort,
  Dialog,
  Drawer,
  DrawerBody,
  EmptyState,
  FieldRow,
  FilterBar,
  FilterField,
  FilterSpacer,
  FormField,
  FormStack,
  IconButton,
  Input,
  PanelContent,
  SectionHeader,
  Select,
  Textarea,
  Toolbar,
  ToolbarCount,
  ToolbarSeparator,
  useToast,
} from 'niway-admin-kit/ui'
import { useState } from 'react'

type Invite = {
  id: string
  email: string
  status: 'pending' | 'accepted' | 'expired'
  sentAt: number
}

const PAGE_SIZE = 8
const DAY = 86_400_000
const FIRST_SENT = Date.UTC(2026, 0, 5)
const PEOPLE = ['ada', 'alan', 'barbara', 'claude', 'donald', 'edsger', 'frances', 'grace']
const DOMAINS = ['example.com', 'acme.test', 'globex.test']
const STATUSES = ['pending', 'accepted', 'expired'] as const

const SEED: Invite[] = DOMAINS.flatMap((domain, d) =>
  PEOPLE.map((person, p) => {
    const n = d * PEOPLE.length + p
    return {
      id: `inv_${n + 1}`,
      email: `${person}@${domain}`,
      status: STATUSES[n % STATUSES.length]!,
      sentAt: FIRST_SENT + ((n * 7) % 23) * DAY,
    }
  }),
)

/** `DataTable` types the sort by any column id, not only the sortable ones. */
type Sort = DataTableSort<'email' | 'status' | 'sentAt'>

const TONE: Record<Invite['status'], BadgeTone> = {
  pending: 'warning',
  accepted: 'positive',
  expired: 'neutral',
}

const day = (time: number) =>
  new Date(time).toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** What a backend would do: filter, sort, then cut one page. */
function query(all: Invite[], search: string, sort: Sort, offset: number) {
  const found = all.filter((invite) => invite.email.includes(search.trim().toLowerCase()))
  const sign = sort.direction === 'asc' ? 1 : -1
  found.sort((a, b) =>
    sort.by === 'email' ? sign * a.email.localeCompare(b.email) : sign * (a.sentAt - b.sentAt),
  )
  return { rows: found.slice(offset, offset + PAGE_SIZE), total: found.length }
}

export function InvitesSection() {
  const toast = useToast()
  const [invites, setInvites] = useState(SEED)
  const [view, setView] = useState<'data' | 'loading' | 'empty' | 'error'>('data')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<Sort>({ by: 'sentAt', direction: 'desc' })
  const [offset, setOffset] = useState(0)
  const [selection, setSelection] = useState(new Map<string, Invite>())
  const [opened, setOpened] = useState<Invite | null>(null)
  const [revoking, setRevoking] = useState<Invite[] | null>(null)
  const [writing, setWriting] = useState(false)
  const [email, setEmail] = useState('')

  const result = query(invites, search, sort, offset)

  const resend = (targets: Invite[]) =>
    toast({
      tone: 'success',
      title: targets.length === 1 ? 'Invite sent again' : `${targets.length} invites sent again`,
      description: targets.length === 1 ? targets[0]!.email : undefined,
    })

  const revoke = (targets: Invite[]) => {
    const gone = new Set(targets.map((invite) => invite.id))
    const left = invites.filter((invite) => !gone.has(invite.id))
    setInvites(left)
    // Revoking a whole last page would leave an empty one.
    const pages = Math.ceil(query(left, search, sort, 0).total / PAGE_SIZE)
    setOffset((current) => Math.min(current, Math.max(0, pages - 1) * PAGE_SIZE))
    setSelection((current) => new Map([...current].filter(([id]) => !gone.has(id))))
    toast({ tone: 'info', title: `${targets.length} revoked` })
  }

  const send = () => {
    const sent: Invite = {
      id: `inv_${Date.now()}`,
      email: email.trim().toLowerCase(),
      status: 'pending',
      sentAt: Date.now(),
    }
    setInvites((current) => [sent, ...current])
    setEmail('')
    setWriting(false)
    toast({ tone: 'success', title: 'Invite sent', description: sent.email })
  }

  return (
    <PanelContent>
      <SectionHeader
        title="Invites"
        meta="A section of the host app, built with niway-admin-kit/ui"
        actions={
          <Button variant="primary" iconLeft="plus" onClick={() => setWriting(true)}>
            New invite
          </Button>
        }
      />
      <FilterBar>
        <FilterField width={270}>
          <Input
            aria-label="Search by email"
            placeholder="Search by email"
            iconLeft="search"
            value={search}
            onValueChange={(value) => {
              setSearch(value)
              setOffset(0)
            }}
          />
        </FilterField>
        <FilterSpacer />
        <FilterField width={190}>
          <Select
            aria-label="Show"
            value={view}
            options={[
              { value: 'data', label: 'Show data' },
              { value: 'loading', label: 'Show loading' },
              { value: 'empty', label: 'Show empty' },
              { value: 'error', label: 'Show error' },
            ]}
            onValueChange={setView}
          />
        </FilterField>
      </FilterBar>

      <DataTable
        aria-label="Invites"
        rows={view === 'loading' ? null : view === 'empty' ? [] : result.rows}
        columns={[
          { id: 'email', header: 'Email', sortable: true, mono: true },
          {
            id: 'status',
            header: 'Status',
            cell: (invite) => (
              <Badge tone={TONE[invite.status]} dot>
                {invite.status}
              </Badge>
            ),
          },
          {
            id: 'sentAt',
            header: 'Sent',
            sortable: true,
            muted: true,
            // A cell is the host's own element, so it may style what is in it.
            cell: (invite) => <span style={{ whiteSpace: 'nowrap' }}>{day(invite.sentAt)}</span>,
          },
        ]}
        sort={sort}
        onSortChange={(next) => {
          setSort(next)
          setOffset(0)
        }}
        page={{ offset, limit: PAGE_SIZE, total: view === 'empty' ? 0 : result.total }}
        onPageChange={setOffset}
        selection={selection}
        onSelectionChange={setSelection}
        rowLabel={(invite) => invite.email}
        error={view === 'error' ? 'The invite list could not be read.' : null}
        onRetry={() => setView('data')}
        empty={
          <EmptyState
            compact
            icon="inbox"
            title="No invites"
            description="Invites you send show up here."
          />
        }
        onRowClick={setOpened}
        rowActions={(invite) => (
          <>
            <IconButton
              icon="send"
              size="sm"
              label={`Resend to ${invite.email}`}
              onClick={() => resend([invite])}
            />
            <IconButton
              icon="trash-2"
              size="sm"
              label={`Revoke ${invite.email}`}
              onClick={() => setRevoking([invite])}
            />
          </>
        )}
      />

      {selection.size > 0 ? (
        <Toolbar label="Bulk actions">
          <ToolbarCount count={selection.size} label="selected" />
          <ToolbarSeparator />
          <Button size="sm" iconLeft="send" onClick={() => resend([...selection.values()])}>
            Resend
          </Button>
          <Button
            size="sm"
            variant="danger"
            iconLeft="trash-2"
            onClick={() => setRevoking([...selection.values()])}
          >
            Revoke
          </Button>
          <IconButton
            icon="x"
            size="sm"
            label="Clear selection"
            onClick={() => setSelection(new Map())}
          />
        </Toolbar>
      ) : null}

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        tone="danger"
        title={revoking?.length === 1 ? 'Revoke this invite?' : 'Revoke these invites?'}
        description={revoking?.map((invite) => invite.email).join(', ')}
        confirmLabel="Revoke"
        cancelLabel="Keep"
        onConfirm={() => revoke(revoking ?? [])}
      />

      <Dialog
        open={writing}
        onOpenChange={setWriting}
        title="New invite"
        icon="mail"
        footer={
          <>
            <Button variant="secondary" onClick={() => setWriting(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="new-invite">
              Send invite
            </Button>
          </>
        }
      >
        <FormStack
          id="new-invite"
          onSubmit={(event) => {
            event.preventDefault()
            send()
          }}
        >
          <FormField label="Email">
            <Input
              type="email"
              required
              placeholder="name@company.com"
              value={email}
              onValueChange={setEmail}
            />
          </FormField>
          <FormField label="Note" hint="Optional, added to the message">
            <Textarea />
          </FormField>
        </FormStack>
      </Dialog>

      <Drawer
        open={opened !== null}
        onOpenChange={(open) => !open && setOpened(null)}
        title="Invite"
      >
        {opened ? (
          <DrawerBody>
            <FieldRow label="Email" mono>
              {opened.email}
            </FieldRow>
            <FieldRow label="Status">{opened.status}</FieldRow>
            <FieldRow label="Sent">{day(opened.sentAt)}</FieldRow>
          </DrawerBody>
        ) : null}
      </Drawer>
    </PanelContent>
  )
}
