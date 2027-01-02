// @vitest-environment jsdom
import type { ListedPerson, PeopleApi, PeopleConfig } from '@admin-kit/people/client'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminKitProvider, ThemeRoot, ToastProvider } from '@admin-kit/ui'
import { AdminPanel, type AdminPanelProps } from './panel'
import { PersonSessions } from './person-sessions'

afterEach(cleanup)

const config: PeopleConfig = {
  contractVersion: 1,
  models: { invitation: 'invitation' },
  invitationsEnabled: true,
  invitationMode: 'open',
  signUpUrl: 'https://example.com/sign-up',
  canSetStatus: true,
  actions: [],
  maxBatchSize: 2,
  counts: {
    totalUsers: 2,
    activeUsers: 1,
    inactiveUsers: null,
    blockedUsers: 1,
    totalInvitations: 3,
    pendingInvitations: 1,
  },
}

const users: ListedPerson[] = [
  {
    id: 'u1',
    email: 'ada@example.com',
    name: 'Ada',
    status: 'active',
    createdAt: '2026-11-01T10:00:00.000Z',
    meta: { plan: 'pro' },
  },
  {
    id: 'u2',
    email: 'bob@example.com',
    name: '',
    status: 'blocked',
    createdAt: '2026-11-02T10:00:00.000Z',
    meta: null,
  },
]

const invitation = {
  id: 'i1',
  email: 'new@example.com',
  status: 'pending' as const,
  invitedBy: 'boss',
  createdAt: '2026-11-03T10:00:00.000Z',
  expiresAt: null,
  acceptedAt: null,
  revokedAt: null,
}

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failure = (status: number, message: string) =>
  Promise.resolve({ data: null, error: { status, code: 'X', message } })

function fakeApi(overrides: Partial<Record<keyof PeopleApi, unknown>> = {}) {
  const api = {
    config: vi.fn(() => ok(config)),
    list: vi.fn((_query?: unknown) =>
      ok({ users, total: 2, nextCursor: null, enrichError: false }),
    ),
    setStatus: vi.fn(() => ok({ changed: true })),
    runAction: vi.fn(() => ok({ results: [{ id: 'u1', ok: true }] })),
    invitations: vi.fn(() => ok({ invitations: [invitation], total: 1 })),
    invite: vi.fn(() => ok({ created: [invitation], skipped: [], hookFailures: [] })),
    revoke: vi.fn(() => ok({ revoked: [invitation] })),
    profile: vi.fn((_userId: string): unknown => failure(404, 'no profile')),
  }
  return Object.assign(api, overrides) as typeof api
}

async function renderPanel(api = fakeApi(), props: Partial<AdminPanelProps> = {}) {
  render(<AdminPanel client={{ people: api as unknown as PeopleApi }} {...props} />)
  await screen.findByText('Ada')
  return api
}

const openMenu = async (name: string) =>
  userEvent.click(screen.getByRole('button', { name: `Actions for ${name}` }))

describe('People section', () => {
  it('lists accounts with status and meta, and keeps invitations out of the way', async () => {
    await renderPanel()
    expect(screen.getByText('plan: pro')).toBeDefined()
    expect(screen.getByText('bob@example.com')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Invite people' })).toBeDefined()
    expect(screen.queryByRole('textbox', { name: /Email addresses/ })).toBeNull()
    expect(screen.queryByText('new@example.com')).toBeNull()
  })

  it('renders the host slots instead of the automatic badges', async () => {
    await renderPanel(fakeApi(), {
      people: {
        renderRowMeta: (person) => <span>meta of {person.id}</span>,
        renderUserDetail: (person) => <p>detail of {person.id}</p>,
      },
    })
    expect(screen.getByText('meta of u1')).toBeDefined()
    expect(screen.queryByText('plan: pro')).toBeNull()
    await userEvent.click(screen.getByText('Ada'))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('detail of u1')).toBeDefined()
    // The description and the email row.
    expect(within(drawer).getAllByText('ada@example.com')).toHaveLength(2)
  })

  it('filters by a status tile, and hides statuses the directory lacks', async () => {
    const api = await renderPanel()
    expect(screen.queryByRole('button', { name: /Inactive/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /^Blocked/ }))
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'blocked' })),
    )
  })

  it('searches', async () => {
    const api = await renderPanel()
    await userEvent.type(screen.getByRole('searchbox'), 'ada')
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'ada' })),
    )
  })

  it('blocks only after confirming', async () => {
    const api = await renderPanel()
    await openMenu('Ada')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Block' }))
    expect(api.setStatus).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Block' }))
    await waitFor(() =>
      expect(api.setStatus).toHaveBeenCalledWith({ userId: 'u1', status: 'blocked' }),
    )
  })

  it('keeps the dialog open with the server reason when a change is refused', async () => {
    const api = fakeApi({
      setStatus: vi.fn(() => failure(400, 'You cannot block your own account')),
    })
    await renderPanel(api)
    await openMenu('Ada')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Block' }))
    await userEvent.click(screen.getByRole('button', { name: 'Block' }))
    expect(await screen.findByText('You cannot block your own account')).toBeDefined()
    // The change may be stored all the same, so the list is read again.
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
  })

  it('offers no status change when the directory has none', async () => {
    await renderPanel(fakeApi({ config: vi.fn(() => ok({ ...config, canSetStatus: false })) }))
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
  })

  it('offers only what the server lets this role run', async () => {
    const support = { ...config, canSetStatus: false }
    const api = fakeApi({
      config: vi.fn(() => ok({ ...support, operations: ['people.read', 'people.invite'] })),
    })
    await renderPanel(api)
    expect(screen.getByRole('button', { name: 'Invite people' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Pending (1)' }))
    await screen.findByText('new@example.com')
    expect(screen.queryByRole('button', { name: /Revoke/ })).toBeNull()
  })

  it('offers no invite to a role that may only read', async () => {
    await renderPanel(
      fakeApi({ config: vi.fn(() => ok({ ...config, operations: ['people.read'] })) }),
    )
    expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull()
  })

  it('invites several addresses from a dialog, within the batch limit', async () => {
    const api = await renderPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Invite people' }))
    const box = await screen.findByRole('textbox', { name: /Email addresses/ })
    await userEvent.type(box, 'a@x.co, b@x.co c@x.co')
    await userEvent.click(screen.getByRole('button', { name: 'Send invitations' }))
    expect(screen.getByText('Enter at most 2 addresses at a time.')).toBeDefined()
    await userEvent.clear(box)
    await userEvent.type(box, 'a@x.co{Enter}b@x.co')
    await userEvent.click(screen.getByRole('button', { name: 'Send invitations' }))
    await waitFor(() => expect(api.invite).toHaveBeenCalledWith(['a@x.co', 'b@x.co']))
  })

  it('revokes a pending invitation from the drawer', async () => {
    const api = await renderPanel()
    await userEvent.click(screen.getByRole('button', { name: 'Pending (1)' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Revoke the invitation of new@example.com' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith(['i1']))
  })

  it('has no invitation controls when invitations are off', async () => {
    await renderPanel(
      fakeApi({ config: vi.fn(() => ok({ ...config, invitationsEnabled: false })) }),
    )
    expect(screen.queryByRole('button', { name: 'Invite people' })).toBeNull()
    expect(screen.queryByText('Invitations')).toBeNull()
  })

  it('warns, and still lists, when enrichment failed', async () => {
    await renderPanel(
      fakeApi({
        list: vi.fn(() => ok({ users, total: 2, nextCursor: null, enrichError: true })),
      }),
    )
    expect(screen.getByText('Some account details couldn’t load')).toBeDefined()
  })

  it('pages by cursor when there is no total', async () => {
    const list = vi.fn((_query?: unknown) =>
      ok({ users, total: null, nextCursor: 'c1', enrichError: false }),
    )
    await renderPanel(fakeApi({ list }))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c1' })),
    )
  })

  it('stops at a full last page when paging by cursor', async () => {
    const page = Array.from({ length: 25 }, (_, i) => ({
      ...users[0]!,
      id: `p${i}`,
      name: i === 0 ? 'Ada' : `Person ${i}`,
    }))
    const list = vi.fn((query?: { cursor?: string }) =>
      ok({ users: page, total: null, nextCursor: query?.cursor ? null : 'c1', enrichError: false }),
    )
    await renderPanel(fakeApi({ list }))
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true),
    )
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'c1', offset: 0 }))
  })

  it('goes back to the last page when the one shown empties', async () => {
    let total = 26
    const list = vi.fn((query?: { offset?: number }) =>
      ok({
        users: (query?.offset ?? 0) < total ? users : [],
        total,
        nextCursor: null,
        enrichError: false,
      }),
    )
    await renderPanel(fakeApi({ list }))
    total = 25
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await waitFor(() => expect(list).toHaveBeenCalledWith(expect.objectContaining({ offset: 25 })))
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 0 })),
    )
    expect(await screen.findByText('Ada')).toBeDefined()
  })

  it('reloads the counts when the section opens', async () => {
    const api = await renderPanel()
    // Once to find the add-on, once for the section.
    await waitFor(() => expect(api.config).toHaveBeenCalledTimes(2))
  })

  it('retries the pending invitations', async () => {
    const invitations = vi
      .fn()
      .mockImplementationOnce(() => failure(500, 'mail store down'))
      .mockImplementation(() => ok({ invitations: [invitation], total: 1 }))
    await renderPanel(fakeApi({ invitations }))
    await userEvent.click(screen.getByRole('button', { name: 'Pending (1)' }))
    expect(await screen.findByText('mail store down')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('new@example.com')).toBeDefined()
  })

  it('shows the error with a retry', async () => {
    const api = fakeApi({ list: vi.fn(() => failure(500, 'directory down')) })
    render(<AdminPanel client={{ people: api as unknown as PeopleApi }} />)
    expect(await screen.findByText('directory down')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeDefined()
  })
})

describe('People section: blocking', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const timed = () => fakeApi({ config: vi.fn(() => ok({ ...config, canSetBlockExpiry: true })) })

  async function openBlock(api = timed()) {
    await renderPanel(api)
    await openMenu('Ada')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Block' }))
    const dialog = await screen.findByRole('dialog', { name: 'Block user' })
    return { api, dialog: within(dialog) }
  }

  const choose = async (dialog: ReturnType<typeof within>, option: string) => {
    await userEvent.click(dialog.getByRole('combobox', { name: 'Block until' }))
    await userEvent.click(await screen.findByRole('option', { name: option }))
  }

  it('says which sessions end, and blocks until unblocked by default', async () => {
    const { api, dialog } = await openBlock()
    expect(dialog.getByText(/Every current session of Ada ends now/)).toBeDefined()
    expect(dialog.getByText(/until you unblock them/)).toBeDefined()
    await userEvent.type(dialog.getByRole('textbox', { name: /Reason/ }), '  spam  ')
    await userEvent.click(dialog.getByRole('button', { name: 'Block' }))
    await waitFor(() =>
      expect(api.setStatus).toHaveBeenCalledWith({
        userId: 'u1',
        status: 'blocked',
        reason: 'spam',
      }),
    )
  })

  it.each([
    ['1 hour', 1],
    ['24 hours', 24],
    ['7 days', 168],
  ])('sends the end of %s', async (option, hours) => {
    const { api, dialog } = await openBlock()
    await choose(dialog, option)
    expect(dialog.getByText(/^Ends /)).toBeDefined()
    const from = Date.now()
    await userEvent.click(dialog.getByRole('button', { name: 'Block' }))
    await waitFor(() => expect(api.setStatus).toHaveBeenCalled())
    const sent = (api.setStatus.mock.calls[0] as unknown as [{ expiresAt: string }])[0]
    const length = new Date(sent.expiresAt).getTime() - from
    expect(Math.abs(length - hours * 3_600_000)).toBeLessThan(60_000)
  })

  it('reads a custom end in the admin’s time zone and names the zone', async () => {
    vi.stubEnv('TZ', 'America/Lima')
    const { api, dialog } = await openBlock()
    await choose(dialog, 'Custom date and time')
    fireEvent.change(dialog.getByLabelText(/End date and time/), {
      target: { value: '2099-03-01T10:00' },
    })
    expect(dialog.getByText(/^Ends Mar 1, 2099, 10:00 AM GMT-5$/)).toBeDefined()
    await userEvent.click(dialog.getByRole('button', { name: 'Block' }))
    await waitFor(() =>
      expect(api.setStatus).toHaveBeenCalledWith({
        userId: 'u1',
        status: 'blocked',
        expiresAt: '2099-03-01T15:00:00.000Z',
      }),
    )
  })

  it.each([
    ['', 'Choose a date and time.'],
    ['2020-01-01T10:00', 'Choose a time in the future.'],
  ])('does not send the custom end "%s"', async (value, message) => {
    const { api, dialog } = await openBlock()
    await choose(dialog, 'Custom date and time')
    fireEvent.change(dialog.getByLabelText(/End date and time/), { target: { value } })
    await userEvent.click(dialog.getByRole('button', { name: 'Block' }))
    expect(await dialog.findByRole('alert')).toHaveProperty('textContent', message)
    expect(api.setStatus).not.toHaveBeenCalled()
    // The refusal was about the old choice, so a new one drops it.
    await choose(dialog, '24 hours')
    expect(dialog.queryByRole('alert')).toBeNull()
  })

  it('offers no end date when the directory cannot lift a block', async () => {
    const { dialog } = await openBlock(fakeApi())
    expect(dialog.queryByRole('combobox', { name: 'Block until' })).toBeNull()
    expect(dialog.getByRole('textbox', { name: /Reason/ })).toBeDefined()
  })

  it('shows until when and why someone is blocked', async () => {
    const blocked = {
      ...users[0]!,
      status: 'blocked' as const,
      banReason: 'chargeback',
      banExpiresAt: '2099-03-01T15:00:00.000Z',
    }
    const api = timed()
    api.list = vi.fn((_query?: unknown) =>
      ok({ users: [blocked], total: 1, nextCursor: null, enrichError: false }),
    )
    await renderPanel(api)
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))
    expect(drawer.getByText('Blocked until')).toBeDefined()
    expect(drawer.getByText(/2099/)).toBeDefined()
    expect(drawer.getByText('chargeback')).toBeDefined()
  })
})

describe('People section: activity', () => {
  const change = {
    id: 'c1',
    source: 'host',
    event: 'Status changed to blocked',
    occurredAt: '2026-12-01T10:00:00.000Z',
    subject: null,
    actorId: 'boss',
    actor: { id: 'boss', name: 'Grace', email: 'boss@example.com' },
  }
  const joined = {
    id: 'w1:joined',
    source: 'waitlist',
    event: 'joined',
    occurredAt: '2026-11-01T10:00:00.000Z',
    subject: null,
    actorId: null,
    actor: null,
  }
  const profile = (activity: Record<string, unknown> = {}, userId = 'u1') => ({
    user: users.find((user) => user.id === userId)!,
    enrichError: false,
    activity: { events: [], truncated: false, unavailable: [], restricted: false, ...activity },
  })

  const withProfile = (read: (userId: string) => unknown) =>
    fakeApi({ config: vi.fn(() => ok({ ...config, hasProfile: true })), profile: vi.fn(read) })

  const openPerson = async (name: string) => {
    await userEvent.click(screen.getByText(name))
    return within(await screen.findByRole('dialog'))
  }
  const showActivity = (drawer: ReturnType<typeof within>) =>
    userEvent.click(drawer.getByRole('tab', { name: 'Activity' }))
  const close = async () => {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }

  it('has no tabs when the server serves no profile', async () => {
    await renderPanel()
    const drawer = await openPerson('Ada')
    expect(drawer.queryByRole('tab')).toBeNull()
    expect(drawer.getByText('Created')).toBeDefined()
  })

  it('opens on the overview with the host detail, and reads activity on demand', async () => {
    const api = await renderPanel(
      withProfile(() => ok(profile({ events: [change, joined] }))),
      { people: { renderUserDetail: (person) => <p>detail of {person.id}</p> } },
    )
    const drawer = await openPerson('Ada')
    expect(drawer.getByText('detail of u1')).toBeDefined()
    expect(api.profile).not.toHaveBeenCalled()

    // The keyboard moves between the tabs.
    drawer.getByRole('tab', { name: 'Overview' }).focus()
    await userEvent.keyboard('{ArrowRight}{Enter}')

    const entries = within(await drawer.findByRole('list', { name: 'Activity' })).getAllByRole(
      'listitem',
    )
    expect(entries).toHaveLength(2)
    expect(entries[0]!.textContent).toContain('Status changed to blocked')
    expect(entries[0]!.textContent).toContain('App · By Grace')
    expect(entries[0]!.querySelector('time')?.getAttribute('datetime')).toBe(change.occurredAt)
    expect(entries[1]!.textContent).toContain('Joined the waitlist')
    expect(entries[1]!.textContent).toContain('Waitlist · Actor unknown')

    // Reopening starts on the overview and reads again.
    await close()
    const again = await openPerson('Ada')
    expect(again.getByRole('tab', { name: 'Overview' }).getAttribute('aria-selected')).toBe('true')
    await showActivity(again)
    expect(await again.findByText('Status changed to blocked')).toBeDefined()
    expect(api.profile).toHaveBeenCalledTimes(2)
  })

  it('never shows one person’s history under another, however late it arrives', async () => {
    let answerAda!: (value: unknown) => void
    const ada = new Promise((resolve) => (answerAda = resolve))
    await renderPanel(
      withProfile((userId) => (userId === 'u1' ? ada : ok(profile({ events: [joined] }, 'u2')))),
    )
    await showActivity(await openPerson('Ada'))
    await close()
    const drawer = await openPerson('bob@example.com')
    await showActivity(drawer)
    expect(await drawer.findByText('Joined the waitlist')).toBeDefined()

    answerAda({ data: profile({ events: [change] }), error: null })
    await ada

    expect(drawer.queryByText('Status changed to blocked')).toBeNull()
    expect(drawer.getByText('Joined the waitlist')).toBeDefined()
  })

  it('says when there is nothing, and when it could not load', async () => {
    let fail = true
    await renderPanel(withProfile(() => (fail ? failure(500, 'boom') : ok(profile()))))
    const drawer = await openPerson('Ada')
    await showActivity(drawer)
    expect(await drawer.findByText('Couldn’t load activity')).toBeDefined()
    expect(drawer.queryByText('No activity recorded yet.')).toBeNull()

    fail = false
    await userEvent.click(drawer.getByRole('button', { name: 'Retry' }))
    expect(await drawer.findByText('No activity recorded yet.')).toBeDefined()
  })

  it('offers Retry when the request itself fails', async () => {
    let fail = true
    await renderPanel(
      withProfile(() => (fail ? Promise.reject(new TypeError('Failed to fetch')) : ok(profile()))),
    )
    const drawer = await openPerson('Ada')
    await showActivity(drawer)
    expect(await drawer.findByText('Couldn’t load activity')).toBeDefined()

    fail = false
    await userEvent.click(drawer.getByRole('button', { name: 'Retry' }))
    expect(await drawer.findByText('No activity recorded yet.')).toBeDefined()
  })

  it('tells an incomplete or restricted history from an empty one', async () => {
    await renderPanel(
      withProfile(() =>
        ok(profile({ unavailable: ['early-access'], restricted: true, truncated: false })),
      ),
    )
    const drawer = await openPerson('Ada')
    await showActivity(drawer)

    expect(await drawer.findByText('Activity is incomplete')).toBeDefined()
    expect(drawer.getByText('Couldn’t load: Early access')).toBeDefined()
    expect(drawer.getByText('Your role doesn’t show all activity.')).toBeDefined()
    expect(drawer.getByRole('button', { name: 'Retry' })).toBeDefined()
    expect(drawer.queryByText('No activity recorded yet.')).toBeNull()
  })
})

describe('People internal notes', () => {
  const note = (overrides: Record<string, unknown> = {}) => ({
    id: 'n1',
    userId: 'u1',
    authorId: 'boss',
    author: { id: 'boss', name: 'Grace', email: 'grace@example.com' },
    body: 'Called about billing',
    createdAt: '2026-11-04T10:00:00.000Z',
    updatedAt: '2026-11-04T10:00:00.000Z',
    version: 1,
    canEdit: true,
    canDelete: true,
    ...overrides,
  })
  const page = (...notes: ReturnType<typeof note>[]) => ok({ notes, total: notes.length })

  function notesApi(overrides: Record<string, unknown> = {}, extra: Partial<PeopleConfig> = {}) {
    const api = {
      notes: vi.fn((_userId: string, _query?: unknown): unknown => page(note())),
      createNote: vi.fn((_userId: string, _body: string): unknown => ok(note())),
      updateNote: vi.fn((_note: unknown): unknown => ok(note())),
      deleteNote: vi.fn((_note: unknown): unknown => ok({ deleted: true })),
      ...overrides,
    }
    return Object.assign(
      fakeApi({
        config: vi.fn(() => ok({ ...config, hasProfile: true, notesEnabled: true, ...extra })),
      }),
      api,
    )
  }

  const openPerson = async (name: string) => {
    await userEvent.click(screen.getByText(name))
    return within(await screen.findByRole('dialog'))
  }
  const openNotes = async (name = 'Ada') => {
    const drawer = await openPerson(name)
    await userEvent.click(drawer.getByRole('tab', { name: 'Notes' }))
    return drawer
  }
  const composer = (drawer: ReturnType<typeof within>) =>
    drawer.getByRole('textbox', { name: 'Add internal note' }) as HTMLTextAreaElement

  it('reads notes only when the tab opens, with the author and time', async () => {
    const api = notesApi()
    await renderPanel(api)
    const drawer = await openPerson('Ada')
    expect(api.notes).not.toHaveBeenCalled()

    await userEvent.click(drawer.getByRole('tab', { name: 'Notes' }))

    expect(await drawer.findByText('Called about billing')).toBeDefined()
    expect(drawer.getByText(/By Grace/)).toBeDefined()
    expect(drawer.getByRole('list', { name: 'Notes' }).querySelector('time')).not.toBeNull()
    expect(drawer.getByText('Only team members with access to notes can see this.')).toBeDefined()
  })

  it('names nobody for an author who cannot be named', async () => {
    await renderPanel(notesApi({ notes: vi.fn(() => page(note({ author: null }))) }))
    const drawer = await openNotes()
    expect(await drawer.findByText(/Author unavailable/)).toBeDefined()
  })

  it('has no Notes tab without the read grant, or on a server without notes', async () => {
    const operations = ['people.read' as const]
    const denied = notesApi({}, { operations })
    await renderPanel(denied)
    const drawer = await openPerson('Ada')
    expect(drawer.getByRole('tab', { name: 'Activity' })).toBeDefined()
    expect(drawer.queryByRole('tab', { name: 'Notes' })).toBeNull()
    expect(denied.notes).not.toHaveBeenCalled()
    cleanup()

    await renderPanel(notesApi({}, { notesEnabled: undefined }))
    expect((await openPerson('Ada')).queryByRole('tab', { name: 'Notes' })).toBeNull()
  })

  it('offers no composer to a reader', async () => {
    const operations = ['people.read' as const, 'people.notes.read' as const]
    await renderPanel(
      notesApi(
        { notes: vi.fn(() => page(note({ canEdit: false, canDelete: false }))) },
        { operations },
      ),
    )
    const drawer = await openNotes()
    expect(await drawer.findByText('Called about billing')).toBeDefined()
    expect(drawer.queryByRole('textbox')).toBeNull()
    expect(drawer.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it.each([
    ['is refused', () => failure(500, 'Database is read-only'), 'Database is read-only'],
    ['never arrives', () => Promise.reject(new TypeError('offline')), 'The request failed'],
  ])('keeps the draft when a save %s, then clears it once saved', async (_, fail, message) => {
    const createNote = vi.fn((_userId: string, _body: string): unknown => fail())
    const api = notesApi({ createNote })
    await renderPanel(api)
    const drawer = await openNotes()
    await userEvent.type(composer(drawer), 'Wants an invoice')

    await userEvent.click(drawer.getByRole('button', { name: 'Add note' }))

    expect(await drawer.findByText(message)).toBeDefined()
    expect(composer(drawer).value).toBe('Wants an invoice')
    // A look at another tab does not lose it either.
    await userEvent.click(drawer.getByRole('tab', { name: 'Overview' }))
    await userEvent.click(drawer.getByRole('tab', { name: 'Notes' }))
    expect(composer(drawer).value).toBe('Wants an invoice')

    createNote.mockImplementation(() => ok(note()))
    await userEvent.click(drawer.getByRole('button', { name: 'Add note' }))
    await waitFor(() => expect(composer(drawer).value).toBe(''))
    expect(createNote).toHaveBeenLastCalledWith('u1', 'Wants an invoice')
    expect(api.notes.mock.calls.length).toBe(2)
  })

  it('carries no draft and no late answer over to the next account', async () => {
    let late!: (value: unknown) => void
    const api = notesApi({
      notes: vi.fn((userId: string) =>
        userId === 'u1' ? new Promise((resolve) => (late = resolve)) : page(),
      ),
    })
    await renderPanel(api)
    let drawer = await openNotes()
    await userEvent.type(composer(drawer), 'About Ada')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    drawer = await openNotes('bob@example.com')
    expect(composer(drawer).value).toBe('')
    late({ data: { notes: [note()], total: 1 }, error: null })

    expect(await drawer.findByText('No notes yet.')).toBeDefined()
    expect(drawer.queryByText('Called about billing')).toBeNull()
  })

  it('offers Retry when the notes cannot be read', async () => {
    const notes = vi.fn((): unknown => Promise.reject(new TypeError('offline')))
    await renderPanel(notesApi({ notes }))
    const drawer = await openNotes()
    expect(await drawer.findByText('Couldn’t load notes')).toBeDefined()

    notes.mockImplementation(() => page(note()))
    await userEvent.click(drawer.getByRole('button', { name: 'Retry' }))

    expect(await drawer.findByText('Called about billing')).toBeDefined()
  })

  it('shows the newer text after a conflict, and saves over it only on a second try', async () => {
    const newer = note({ body: 'Changed in another tab', version: 2 })
    const notes = vi.fn((): unknown => page(note()))
    const updateNote = vi.fn((_note: unknown): unknown => failure(409, 'changed'))
    const api = notesApi({
      notes,
      updateNote: vi.fn((input: unknown) => {
        notes.mockImplementation(() => page(newer))
        return Promise.resolve(updateNote(input)).then((result: any) =>
          result.error ? { data: null, error: { ...result.error, code: 'NOTE_CONFLICT' } } : result,
        )
      }),
    })
    await renderPanel(api)
    const drawer = await openNotes()
    await userEvent.click(await drawer.findByRole('button', { name: 'Edit' }))
    const field = drawer.getByRole('textbox', { name: 'Edit note' }) as HTMLTextAreaElement
    await userEvent.clear(field)
    await userEvent.type(field, 'My version')

    await userEvent.click(drawer.getByRole('button', { name: 'Save changes' }))

    expect(await drawer.findByText('Changed in another tab')).toBeDefined()
    expect(drawer.getByText(/This note changed since you opened it/)).toBeDefined()
    expect(field.value).toBe('My version')
    expect(api.updateNote).toHaveBeenCalledTimes(1)

    updateNote.mockImplementation(() => ok(newer))
    await userEvent.click(drawer.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(api.updateNote).toHaveBeenLastCalledWith({
        userId: 'u1',
        id: 'n1',
        version: 2,
        body: 'My version',
      }),
    )
  })

  it('keeps the text and says so when the edited note is gone after a conflict', async () => {
    const notes = vi.fn((): unknown => page(note()))
    const updateNote = vi.fn((_note: unknown): unknown => {
      notes.mockImplementation(() => page(note({ id: 'n2', body: 'Another note' })))
      return Promise.resolve({
        data: null,
        error: { status: 409, code: 'NOTE_CONFLICT', message: 'changed' },
      })
    })
    await renderPanel(notesApi({ notes, updateNote }))
    const drawer = await openNotes()
    await userEvent.click(await drawer.findByRole('button', { name: 'Edit' }))
    const field = drawer.getByRole('textbox', { name: 'Edit note' })
    await userEvent.clear(field)
    await userEvent.type(field, 'My version')

    await userEvent.click(drawer.getByRole('button', { name: 'Save changes' }))

    expect(await drawer.findByText(/no longer on this page/)).toBeDefined()
    const kept = drawer.getByRole('textbox', { name: 'Edit note' }) as HTMLTextAreaElement
    expect(kept.value).toBe('My version')
    expect(drawer.queryByRole('button', { name: 'Save changes' })).toBeNull()
    expect(drawer.getByRole('button', { name: 'Edit' })).toHaveProperty('disabled', true)

    await userEvent.click(drawer.getByRole('button', { name: 'Discard my text' }))

    expect(drawer.queryByRole('textbox', { name: 'Edit note' })).toBeNull()
    expect(drawer.getByRole('button', { name: 'Edit' })).toHaveProperty('disabled', false)
  })

  it.each(['add', 'edit'] as const)(
    'keeps one write busy when the other finishes first: %s',
    async (first) => {
      const pending = () => {
        let resolve = (_result: unknown) => {}
        const promise = new Promise((done) => {
          resolve = done
        })
        return { promise, resolve }
      }
      const writes = { add: pending(), edit: pending() }
      await renderPanel(
        notesApi({
          createNote: vi.fn(() => writes.add.promise),
          updateNote: vi.fn(() => writes.edit.promise),
        }),
      )
      const drawer = await openNotes()
      await userEvent.click(await drawer.findByRole('button', { name: 'Edit' }))
      await userEvent.type(composer(drawer), 'Wants an invoice')
      const buttons = {
        add: drawer.getByRole('button', { name: 'Add note' }),
        edit: drawer.getByRole('button', { name: 'Save changes' }),
      }
      await userEvent.click(buttons.add)
      await userEvent.click(buttons.edit)

      writes[first].resolve(await ok(note()))

      const other = first === 'add' ? 'edit' : 'add'
      if (first === 'add') await waitFor(() => expect(composer(drawer).value).toBe(''))
      else {
        await waitFor(() =>
          expect(drawer.queryByRole('button', { name: 'Save changes' })).toBeNull(),
        )
      }
      expect(buttons[other]).toHaveProperty('disabled', true)
    },
  )

  it('deletes only after confirming, and says why when it cannot', async () => {
    const deleteNote = vi.fn((_note: unknown): unknown => Promise.reject(new TypeError('offline')))
    const api = notesApi({ deleteNote })
    await renderPanel(api)
    const drawer = await openNotes()
    await userEvent.click(await drawer.findByRole('button', { name: 'Delete' }))
    expect(deleteNote).not.toHaveBeenCalled()
    const dialog = within(await screen.findByRole('dialog', { name: 'Delete this note?' }))

    await userEvent.click(dialog.getByRole('button', { name: 'Delete' }))
    expect(await dialog.findByText('The request failed')).toBeDefined()

    deleteNote.mockImplementation(() => ok({ deleted: true }))
    await userEvent.click(dialog.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Delete this note?')).toBeNull())
    expect(deleteNote).toHaveBeenLastCalledWith({ userId: 'u1', id: 'n1', version: 1 })
  })
})

describe('People sessions', () => {
  const session = (overrides: Record<string, unknown> = {}) => ({
    id: 's1',
    device: 'Chrome · macOS',
    createdAt: '2026-12-01T10:00:00.000Z',
    expiresAt: '2026-12-08T10:00:00.000Z',
    current: false,
    ...overrides,
  })
  const listed = (sessions: ReturnType<typeof session>[], extra: Record<string, unknown> = {}) =>
    ok({ sessions, truncated: false, ownAccount: false, revocationDelaySeconds: 0, ...extra })
  const two = () => listed([session(), session({ id: 's2', device: 'Safari · iOS' })])

  function sessionsApi(overrides: Record<string, unknown> = {}, extra: Partial<PeopleConfig> = {}) {
    const api = {
      sessions: vi.fn((_userId: string): unknown => two()),
      revokeSession: vi.fn((_userId: string, _id: string): unknown => ok({ revoked: true })),
      revokeAllSessions: vi.fn((userId: string): unknown => ok({ userId, ownAccount: false })),
      ...overrides,
    }
    return Object.assign(
      fakeApi({
        config: vi.fn(() =>
          ok({
            ...config,
            hasProfile: true,
            sessionsEnabled: true,
            canListSessions: true,
            canRevokeSession: true,
            canRevokeAllSessions: true,
            ...extra,
          }),
        ),
      }),
      api,
    )
  }

  const openSessions = async (name = 'Ada') => {
    await userEvent.click(screen.getByText(name))
    const drawer = within(await screen.findByRole('dialog'))
    await userEvent.click(drawer.getByRole('tab', { name: 'Sessions' }))
    return drawer
  }
  const dialog = async (name: string) => within(await screen.findByRole('dialog', { name }))
  const endButtons = (drawer: ReturnType<typeof within>) =>
    drawer.getAllByRole('button', { name: /^End session:/ })

  it('ends one session after naming the account, and takes it off the list', async () => {
    const api = sessionsApi()
    await renderPanel(api)
    const drawer = await openSessions()
    expect(await drawer.findByText('Safari · iOS')).toBeDefined()

    await userEvent.click(endButtons(drawer)[1]!)
    const confirm = await dialog('End this session of Ada?')
    expect(confirm.getByText(/Safari · iOS, started/)).toBeDefined()
    api.sessions.mockImplementation(() => listed([session()]))
    await userEvent.click(confirm.getByRole('button', { name: 'End session' }))

    expect(api.revokeSession).toHaveBeenCalledWith('u1', 's2')
    await waitFor(() => expect(drawer.queryByText('Safari · iOS')).toBeNull())
    expect(await screen.findByText('Session of Ada ended')).toBeDefined()
  })

  it('confirms ending all of them, and warns about the own account', async () => {
    const api = sessionsApi({
      sessions: vi.fn(() => listed([session({ current: true })], { ownAccount: true })),
      revokeAllSessions: vi.fn(() => ok({ userId: 'u1', ownAccount: true })),
    })
    await renderPanel(api)
    const drawer = await openSessions()
    expect(await drawer.findByText('This session')).toBeDefined()

    await userEvent.click(drawer.getByRole('button', { name: 'End all sessions' }))
    const confirm = await dialog('End all sessions of Ada?')
    expect(confirm.getByText(/This is your own account/)).toBeDefined()
    expect(api.revokeAllSessions).not.toHaveBeenCalled()
    await userEvent.click(confirm.getByRole('button', { name: 'End all sessions' }))

    expect(await drawer.findByText(/You ended your own session/)).toBeDefined()
  })

  it('offers Retry when the sessions cannot be read', async () => {
    const sessions = vi.fn((): unknown => Promise.reject(new TypeError('offline')))
    await renderPanel(sessionsApi({ sessions }))
    const drawer = await openSessions()
    expect(await drawer.findByText('Couldn’t load sessions')).toBeDefined()

    sessions.mockImplementation(two)
    await userEvent.click(drawer.getByRole('button', { name: 'Retry' }))

    expect(await drawer.findByText('Safari · iOS')).toBeDefined()
  })

  it('keeps the dialog open with the reason when a session is not ended', async () => {
    const revokeSession = vi.fn(() => Promise.reject(new TypeError('offline')))
    await renderPanel(sessionsApi({ revokeSession }))
    const drawer = await openSessions()
    await drawer.findByText('Safari · iOS')

    await userEvent.click(endButtons(drawer)[0]!)
    const confirm = await dialog('End this session of Ada?')
    await userEvent.click(confirm.getByRole('button', { name: 'End session' }))

    expect((await confirm.findByRole('alert')).textContent).toBeTruthy()
  })

  it('shows no late list under the next account', async () => {
    let late!: (value: unknown) => void
    const api = sessionsApi({
      sessions: vi.fn((userId: string) =>
        userId === 'u1' ? new Promise((resolve) => (late = resolve)) : listed([]),
      ),
    })
    await renderPanel(api)
    await openSessions()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    const drawer = await openSessions('bob@example.com')
    late({ data: { sessions: [session()], truncated: false }, error: null })

    expect(await drawer.findByText('No active sessions.')).toBeDefined()
    expect(drawer.queryByText('Chrome · macOS')).toBeNull()
  })

  it('offers only what this admin may do', async () => {
    const api = sessionsApi({}, { canListSessions: false, canRevokeSession: false })
    await renderPanel(api)
    const drawer = await openSessions()

    expect(drawer.getByText('Your role does not show the list of sessions.')).toBeDefined()
    expect(api.sessions).not.toHaveBeenCalled()
    await userEvent.click(drawer.getByRole('button', { name: 'End all sessions' }))
    const confirm = await dialog('End all sessions of Ada?')
    expect(confirm.getByText(/If this is your own account/)).toBeDefined()
  })

  it('starts over when it is given another person, open dialog included', async () => {
    const api = sessionsApi({
      sessions: vi.fn((userId: string) => (userId === 'u1' ? two() : new Promise(() => undefined))),
    }) as unknown as PeopleApi
    const view = (userId: string) => (
      <AdminKitProvider client={{}}>
        <ThemeRoot>
          <ToastProvider closeLabel="Close">
            <PersonSessions
              api={api}
              userId={userId}
              name={userId}
              email={`${userId}@example.com`}
              canList
              canRevoke
              canRevokeAll
            />
          </ToastProvider>
        </ThemeRoot>
      </AdminKitProvider>
    )
    const { rerender } = render(view('u1'))
    await screen.findByText('Safari · iOS')
    await userEvent.click(screen.getByRole('button', { name: 'End all sessions' }))
    await dialog('End all sessions of u1?')

    rerender(view('u2'))

    expect(screen.queryByText('Safari · iOS')).toBeNull()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it.each([
    [
      'a server without sessions',
      {
        sessionsEnabled: undefined,
        canListSessions: undefined,
        canRevokeSession: undefined,
        canRevokeAllSessions: undefined,
      },
    ],
    [
      'a role that may only end a session it cannot list',
      { canListSessions: false, canRevokeSession: true, canRevokeAllSessions: false },
    ],
  ])('has no Sessions tab on %s', async (_name, extra) => {
    await renderPanel(sessionsApi({}, extra as Partial<PeopleConfig>))
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))

    expect(drawer.queryByRole('tab', { name: 'Sessions' })).toBeNull()
  })
})

describe('invite codes', () => {
  const code = {
    id: 'c1',
    label: 'Beta',
    maxUses: 5,
    used: 2,
    held: 1,
    remaining: 2,
    status: 'active' as const,
    createdBy: { id: 'boss', name: 'Boss', email: 'boss@example.com' },
    createdAt: '2026-11-03T10:00:00.000Z',
    expiresAt: null,
    revokedAt: null,
  }
  const revoked = {
    ...code,
    id: 'c2',
    label: null,
    held: 0,
    remaining: 0,
    status: 'revoked' as const,
    revokedAt: '2026-11-04T10:00:00.000Z',
  }
  const link = 'https://example.com/sign-up?invite=secret-code'

  function codesApi(
    overrides: Partial<Record<keyof PeopleApi, unknown>> = {},
    extra: Partial<PeopleConfig> = {},
  ) {
    const mocks = {
      inviteCodes: vi.fn(() => ok({ inviteCodes: [code, revoked], total: 2 })),
      createInviteCode: vi.fn(() => ok({ inviteCode: code, code: 'secret-code', link })),
      revokeInviteCode: vi.fn(() => ok({ revoked: true })),
    }
    const api = fakeApi({
      config: vi.fn(() => ok({ ...config, inviteCodesEnabled: true, maxCodeUses: 500, ...extra })),
    })
    return Object.assign(api, mocks, overrides) as typeof api & typeof mocks
  }

  const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

  it('is absent from a server without invite codes', async () => {
    await renderPanel()
    expect(screen.queryByText('Invite codes')).toBeNull()
  })

  it('creates a code, shows its link once and forgets it', async () => {
    const api = codesApi()
    await renderPanel(api)
    await press('Create invite code')
    const uses = await screen.findByRole('spinbutton', { name: 'Maximum uses' })
    await userEvent.type(screen.getByRole('textbox', { name: 'Label' }), ' Beta ')
    await userEvent.clear(uses)
    await userEvent.type(uses, '501')
    await press('Create code')
    expect(screen.getByText('Enter a whole number from 1 to 500.')).toBeDefined()
    expect(api.createInviteCode).not.toHaveBeenCalled()

    await userEvent.clear(uses)
    await userEvent.type(uses, '5')
    await press('Create code')
    expect(api.createInviteCode).toHaveBeenCalledWith({ maxUses: 5, label: 'Beta' })
    expect(await screen.findByDisplayValue(link)).toBeDefined()
    expect(screen.getByRole('button', { name: 'Copy invite link' })).toBeDefined()

    await press('Done')
    await press('Create invite code')
    expect(await screen.findByRole('spinbutton', { name: 'Maximum uses' })).toBeDefined()
    expect(screen.queryByDisplayValue(link)).toBeNull()
  })

  it('drops the code from the dialog as soon as it closes', async () => {
    // An exit animation that never ends keeps the closed dialog mounted.
    const proto = Element.prototype as { getAnimations?: () => unknown[] }
    const original = proto.getAnimations
    proto.getAnimations = () => [{ finished: new Promise(() => {}) }]
    try {
      await renderPanel(codesApi())
      await press('Create invite code')
      await press('Create code')
      await screen.findByDisplayValue(link)
      await press('Done')
      expect(screen.queryByDisplayValue(link)).toBeNull()
    } finally {
      proto.getAnimations = original
    }
  })

  it('refuses an expiry past the latest the server takes, on that field', async () => {
    const api = codesApi({}, { maxCodeExpiry: '2038-01-19T03:14:07.000Z' })
    await renderPanel(api)
    await press('Create invite code')
    const expires = await screen.findByLabelText('Expires')
    expect(expires.getAttribute('max')).toMatch(/^2038-01-(18|19)T\d{2}:\d{2}$/)
    fireEvent.change(expires, { target: { value: '2039-01-01T00:00' } })
    await press('Create code')
    expect(screen.getByText(/Choose a time no later than/)).toBeDefined()
    expect(expires.getAttribute('aria-invalid')).toBe('true')
    expect(api.createInviteCode).not.toHaveBeenCalled()
  })

  it('says why a code was not created, even when the connection drops', async () => {
    await renderPanel(
      codesApi({ createInviteCode: vi.fn(() => Promise.reject(new Error('offline'))) }),
    )
    await press('Create invite code')
    await press('Create code')
    expect(await screen.findByRole('alert')).toBeDefined()
    expect(screen.getByRole('button', { name: 'Create code' })).toBeDefined()
  })

  it('shows used, available and revoked codes, and revokes after confirming', async () => {
    const api = codesApi()
    await renderPanel(api)
    await press('View codes')
    expect(await screen.findByText('2 of 5 used · 2 left')).toBeDefined()
    expect(screen.getByText('Sign-ups in progress: 1')).toBeDefined()
    expect(screen.getByText('Available')).toBeDefined()
    expect(screen.getByText('Revoked')).toBeDefined()
    // A revoked code has nothing left to revoke.
    const revoke = screen.getAllByRole('button', { name: /^Revoke code: Beta/ })
    expect(screen.getAllByRole('button', { name: /^Revoke code/ })).toHaveLength(1)

    await userEvent.click(revoke[0]!)
    expect(api.revokeInviteCode).not.toHaveBeenCalled()
    await press('Revoke code')
    await waitFor(() => expect(api.revokeInviteCode).toHaveBeenCalledWith('c1'))
    await waitFor(() => expect(api.inviteCodes).toHaveBeenCalledTimes(2))
  })

  it('does not call a code available while every use is held', async () => {
    const held = { ...code, used: 4, held: 1, remaining: 0 }
    await renderPanel(codesApi({ inviteCodes: vi.fn(() => ok({ inviteCodes: [held], total: 1 })) }))
    await press('View codes')
    expect(await screen.findByText('All uses held')).toBeDefined()
    expect(screen.queryByText('Available')).toBeNull()
  })

  it('offers Retry when the list cannot be loaded', async () => {
    const inviteCodes = vi
      .fn()
      .mockImplementationOnce(() => Promise.reject(new Error('offline')))
      .mockImplementation(() => ok({ inviteCodes: [], total: 0 }))
    await renderPanel(codesApi({ inviteCodes }))
    await press('View codes')
    expect(await screen.findByText('Could not load the invite codes')).toBeDefined()
    await press('Retry')
    expect(await screen.findByText('No invite codes yet')).toBeDefined()
  })

  it('offers a role that may only read no way to create or revoke', async () => {
    await renderPanel(codesApi({}, { operations: ['people.read', 'people.invite-codes.read'] }))
    expect(screen.queryByRole('button', { name: 'Create invite code' })).toBeNull()
    await press('View codes')
    await screen.findByText('2 of 5 used · 2 left')
    expect(screen.queryByRole('button', { name: /^Revoke code/ })).toBeNull()
  })
})

describe('People privacy', () => {
  const modules = ['account', 'people', 'waitlist']
  const plan = (deletion: Record<string, unknown> = {}) =>
    ok({
      export: { modules, excluded: ['internal-notes', 'credentials-and-tokens'] },
      deletion: {
        modules,
        retained: ['actor-ids', 'deletion-record'],
        blocker: null,
        missing: [],
        review: [],
        operation: null,
        ...deletion,
      },
    })
  const outcome = (status: string, stage: string | null = null) => ({
    operationId: 'op1',
    userId: 'u1',
    status,
    stage,
    review: [],
  })
  const prepared = (extra: Record<string, unknown> = {}) =>
    ok({
      token: 'tok',
      expiresAt: '2026-12-01T10:05:00.000Z',
      complete: true,
      modules: [{ id: 'account', status: 'included' }],
      review: [],
      ...extra,
    })

  function privacyApi(overrides: Record<string, unknown> = {}) {
    const api = {
      account: vi.fn((_userId: string): unknown => plan()),
      exportAccount: vi.fn((_userId: string): unknown => prepared()),
      downloadExport: vi.fn((_token: string): unknown =>
        ok({ format: 'admin-kit.account-export' }),
      ),
      deleteAccount: vi.fn((_userId: string, _email: string): unknown => ok(outcome('completed'))),
      deletions: vi.fn((): unknown => ok({ deletions: [] })),
      ...overrides,
    }
    return Object.assign(
      fakeApi({ config: vi.fn(() => ok({ ...config, canExport: true, canDelete: true })) }),
      api,
    )
  }

  const openPrivacy = async () => {
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))
    // Without a profile there are no tabs: the section sits under the details.
    await drawer.findByText('Export this account')
    return drawer
  }
  const dialog = async () =>
    within(await screen.findByRole('dialog', { name: 'Delete Ada’s account?' }))

  function fileSaves() {
    URL.createObjectURL = vi.fn(() => 'blob:test')
    URL.revokeObjectURL = vi.fn()
    return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  }

  it('shows nothing without the capability, and reads nothing', async () => {
    const api = privacyApi()
    api.config = vi.fn(() => ok(config)) as never
    await renderPanel(api)
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))
    expect(drawer.queryByText('Export this account')).toBeNull()
    expect(api.account).not.toHaveBeenCalled()
    expect(api.deletions).not.toHaveBeenCalled()
  })

  it('is a tab of its own beside a profile', async () => {
    const api = privacyApi()
    api.config = vi.fn(() => ok({ ...config, hasProfile: true, canExport: true })) as never
    await renderPanel(api)
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))
    await userEvent.click(drawer.getByRole('tab', { name: 'Privacy' }))
    expect(await drawer.findByText('Export this account')).toBeDefined()
  })

  it('names what an export covers, then downloads it', async () => {
    const saved = fileSaves()
    const api = privacyApi()
    await renderPanel(api)
    const drawer = await openPrivacy()
    expect(drawer.getByText(/^Leaves out: internal notes; passwords/)).toBeDefined()
    expect(drawer.getByText(/^Covers: Profile, sign-in methods and sessions;/)).toBeDefined()

    await userEvent.click(drawer.getByRole('button', { name: 'Request export' }))
    await userEvent.click(await drawer.findByRole('button', { name: 'Download JSON' }))

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
    expect(api.downloadExport).toHaveBeenCalledWith('tok')
    saved.mockRestore()
  })

  it('says an export is incomplete, and asks again once the link expired', async () => {
    const api = privacyApi({
      exportAccount: vi.fn(() =>
        prepared({ complete: false, modules: [{ id: 'waitlist', status: 'not-permitted' }] }),
      ),
      downloadExport: vi.fn(() =>
        Promise.resolve({
          data: null,
          error: { status: 403, code: 'DOWNLOAD_EXPIRED', message: 'This download has expired.' },
        }),
      ),
    })
    await renderPanel(api)
    const drawer = await openPrivacy()
    await userEvent.click(drawer.getByRole('button', { name: 'Request export' }))
    expect(await drawer.findByText('This export is incomplete.')).toBeDefined()
    expect(drawer.getByText(/left out, your role cannot read it/)).toBeDefined()

    await userEvent.click(drawer.getByRole('button', { name: 'Download JSON' }))
    expect(await drawer.findByText('This download has expired.')).toBeDefined()
    expect(drawer.queryByRole('button', { name: 'Download JSON' })).toBeNull()
  })

  it('saves no file that arrives after the drawer closed', async () => {
    const saved = fileSaves()
    let late!: (value: unknown) => void
    const api = privacyApi({
      downloadExport: vi.fn(() => new Promise((resolve) => (late = resolve))),
    })
    await renderPanel(api)
    const drawer = await openPrivacy()
    await userEvent.click(drawer.getByRole('button', { name: 'Request export' }))
    await userEvent.click(await drawer.findByRole('button', { name: 'Download JSON' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    late({ data: {}, error: null })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(saved).not.toHaveBeenCalled()
    saved.mockRestore()
  })

  it('deletes only after a review and the typed email', async () => {
    const api = privacyApi()
    await renderPanel(api)
    const drawer = await openPrivacy()
    expect(drawer.queryByRole('button', { name: 'Delete account' })).toBeNull()
    await userEvent.click(drawer.getByRole('button', { name: 'Review deletion' }))
    expect(drawer.getByText(/^Removes: The account/)).toBeDefined()
    expect(drawer.getByText(/^Keeps: their id/)).toBeDefined()
    await userEvent.click(drawer.getByRole('button', { name: 'Delete account' }))

    const confirm = await dialog()
    const field = confirm.getByRole('textbox', { name: 'Type ada@example.com to confirm' })
    await userEvent.type(field, 'bob@example.com')
    await userEvent.click(confirm.getByRole('button', { name: 'Delete account' }))
    expect(await confirm.findByText('That is not this account’s email.')).toBeDefined()
    expect(api.deleteAccount).not.toHaveBeenCalled()

    await userEvent.clear(field)
    await userEvent.type(field, 'ada@example.com')
    await userEvent.click(confirm.getByRole('button', { name: 'Delete account' }))

    expect(await screen.findByText('Ada’s account was deleted')).toBeDefined()
    expect(api.deleteAccount).toHaveBeenCalledWith('u1', 'ada@example.com')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ada' })).toBeNull())
  })

  it('shows where a deletion stopped, and retries it', async () => {
    let attempts = 0
    const api = privacyApi({
      deleteAccount: vi.fn(() =>
        ok(attempts++ === 0 ? outcome('incomplete', 'account') : outcome('completed')),
      ),
    })
    await renderPanel(api)
    const drawer = await openPrivacy()
    await userEvent.click(drawer.getByRole('button', { name: 'Review deletion' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Delete account' }))
    const confirm = await dialog()
    await userEvent.type(confirm.getByRole('textbox'), 'ada@example.com')
    await userEvent.click(confirm.getByRole('button', { name: 'Delete account' }))

    expect(await drawer.findByText('Deletion incomplete')).toBeDefined()
    expect(drawer.getByText('Stopped at: deleting the account in your app.')).toBeDefined()
    // A second deletion is not offered beside the retry.
    expect(drawer.queryByRole('button', { name: 'Delete account' })).toBeNull()
    await userEvent.click(drawer.getByRole('button', { name: 'Retry deletion' }))
    expect(await screen.findByText('Ada’s account was deleted')).toBeDefined()
  })

  it('offers no deletion of a protected account, and says why', async () => {
    const api = privacyApi({ account: vi.fn(() => plan({ blocker: 'protected' })) })
    await renderPanel(api)
    const drawer = await openPrivacy()
    await userEvent.click(drawer.getByRole('button', { name: 'Review deletion' }))
    expect(drawer.getByText(/This account is protected/)).toBeDefined()
    expect(drawer.queryByRole('button', { name: 'Delete account' })).toBeNull()
  })

  const unproven = [
    { module: 'waitlist', id: 'w1' },
    { module: 'people', id: 'i1' },
  ]
  const named = 'waitlist entry w1; invitation i1'

  it('names the records to review before and after a deletion', async () => {
    const api = privacyApi({
      account: vi.fn(() => plan({ review: unproven })),
      deleteAccount: vi.fn(() => ok({ ...outcome('completed'), review: unproven })),
    })
    await renderPanel(api)
    const drawer = await openPrivacy()
    await userEvent.click(drawer.getByRole('button', { name: 'Review deletion' }))
    expect(
      drawer.getByText(
        `Not proven to be this person’s, so a deletion keeps them. Review by hand: ${named}.`,
      ),
    ).toBeDefined()
    await userEvent.click(drawer.getByRole('button', { name: 'Delete account' }))
    const confirm = await dialog()
    await userEvent.type(confirm.getByRole('textbox'), 'ada@example.com')
    await userEvent.click(confirm.getByRole('button', { name: 'Delete account' }))

    // The drawer stays until the list has been read.
    const left = `Ada’s account was deleted. These records were not, review them by hand: ${named}.`
    expect(await drawer.findByText(left)).toBeDefined()
    await userEvent.click(drawer.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('keeps the records to review on screen after a retry from the list', async () => {
    const api = privacyApi({
      deletions: vi.fn(() =>
        ok({
          deletions: [
            { ...outcome('incomplete', 'account'), userId: 'gone', account: null, startedAt: '' },
          ],
        }),
      ),
      deleteAccount: vi.fn(() => ok({ ...outcome('completed'), userId: 'gone', review: unproven })),
    })
    await renderPanel(api)
    await userEvent.click(await screen.findByRole('button', { name: 'Retry deletion: gone' }))
    const left = `gone’s account was deleted. These records were not, review them by hand: ${named}.`
    expect(await screen.findByText(left)).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByText(left)).toBeNull()
  })

  it('offers Retry when the privacy options cannot be read', async () => {
    const account = vi.fn().mockRejectedValueOnce(new Error('offline')).mockReturnValue(plan())
    await renderPanel(privacyApi({ account }))
    await userEvent.click(screen.getByText('Ada'))
    const drawer = within(await screen.findByRole('dialog'))
    expect(await drawer.findByText('Couldn’t load the privacy options')).toBeDefined()
    await userEvent.click(drawer.getByRole('button', { name: 'Retry' }))
    expect(await drawer.findByText('Export this account')).toBeDefined()
  })

  it('retries an unfinished deletion from the list once the account is gone', async () => {
    let done = false
    const api = privacyApi({
      deletions: vi.fn(() =>
        ok({
          deletions: done
            ? []
            : [
                {
                  ...outcome('incomplete', 'verify'),
                  userId: 'gone',
                  account: null,
                  startedAt: '',
                },
              ],
        }),
      ),
      deleteAccount: vi.fn(() => {
        done = true
        return ok({ ...outcome('completed'), userId: 'gone' })
      }),
    })
    await renderPanel(api)
    expect(await screen.findByText('Deletion incomplete: gone')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Retry deletion: gone' }))
    expect(api.deleteAccount).toHaveBeenCalledWith('gone', '')
    await waitFor(() => expect(screen.queryByText('Deletion incomplete: gone')).toBeNull())
  })

  it('offers Retry when unfinished deletions cannot be read', async () => {
    const deletions = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValue(ok({ deletions: [] }))
    await renderPanel(privacyApi({ deletions }))
    const title = 'Couldn’t check for unfinished deletions'
    expect(await screen.findByText(title)).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText(title)).toBeNull())
  })
})
