// @vitest-environment jsdom
import type { WaitlistApi, WaitlistConfig } from '@admin-kit/waitlist/client'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel } from './panel'

afterEach(cleanup)

const configFixture: WaitlistConfig = {
  model: 'waitlistEntry',
  statuses: ['pending', 'approved', 'rejected', 'completed'],
  fields: [
    { name: 'company', label: 'Company', type: 'string', required: false },
    { name: 'seats', label: 'Seats', type: 'number', required: false },
  ],
  actions: [
    { id: 'log-contact', label: 'Log contact', bulk: true },
    { id: 'send-once', label: 'Send once', bulk: false },
  ],
  maxBatchSize: 100,
}

const entry = (n: number, status: string, extra: Record<string, unknown> = {}) => ({
  id: `id-${n}`,
  email: `person${n}@example.com`,
  status,
  position: n,
  source: 'landing',
  locale: 'en',
  createdAt: '2026-10-01T10:00:00.000Z',
  decidedAt: null,
  ...extra,
})

const entries = [
  entry(1, 'pending', { company: 'Acme', seats: 12 }),
  entry(2, 'pending', { company: null, seats: null }),
  entry(3, 'approved', { company: 'Globex' }),
]

type Overrides = Partial<Record<keyof WaitlistApi, unknown>>

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })

function fakeApi(overrides: Overrides = {}) {
  const api = {
    join: vi.fn(),
    status: vi.fn(),
    fields: vi.fn(),
    config: vi.fn(() => ok(configFixture)),
    list: vi.fn(() => ok({ entries, total: entries.length, limit: 25, offset: 0 })),
    stats: vi.fn(() => ok({ total: 3, pending: 2, approved: 1, rejected: 0, completed: 0 })),
    approve: vi.fn((id: string) => ok({ entry: entries.find((e) => e.id === id) })),
    reject: vi.fn(),
    bulkApprove: vi.fn((ids: string[]) =>
      ok({ updated: entries.filter((e) => ids.includes(e.id)), skipped: [], notFound: [] }),
    ),
    bulkReject: vi.fn(),
    runAction: vi.fn((_: string, ids: string[]) =>
      ok({ results: ids.map((id) => ({ id, ok: true })) }),
    ),
    ...overrides,
  }
  return api
}

const failure = (status: number, message = 'nope', policy?: string) =>
  Promise.resolve({ data: null, error: { status, code: 'X', message, policy } })

const panel = (api: ReturnType<typeof fakeApi>, locale?: 'es' | 'en') =>
  render(
    <AdminPanel
      client={{ waitlist: api as unknown as WaitlistApi }}
      branding={{ appName: 'Acme Admin', accent: '#e11d48' }}
      locale={locale}
    />,
  )

describe('AdminPanel', () => {
  it('lists the entries with one column per backend field and an icon button per backend action', async () => {
    panel(fakeApi())

    expect(await screen.findByText('person1@example.com')).toBeTruthy()
    // The sidebar: the app name, the section and its pending count.
    expect(screen.getByText('Acme Admin')).toBeTruthy()
    const nav = screen.getByRole('navigation')
    expect(within(nav).getByRole('button', { name: /Waitlist/ }).textContent).toContain('2')
    // Columns come from `config.fields`; no UI code mentions "Company" or "Seats".
    expect(screen.getByRole('columnheader', { name: /Company/ })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: /Seats/ })).toBeTruthy()
    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('3 people, 0 joined this week')).toBeTruthy()
    // Each row gets every declared action as a labelled icon button.
    expect(screen.getAllByRole('button', { name: 'Log contact' })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Send once' })).toHaveLength(3)
  })

  it('shows the signed-in user and a way back to the app', async () => {
    render(
      <AdminPanel
        client={{ waitlist: fakeApi() as unknown as WaitlistApi }}
        user={{ name: 'Ada', email: 'ada@example.com' }}
        backHref="/home"
        theme="dark"
      />,
    )
    expect(await screen.findByText('ada@example.com')).toBeTruthy()
    expect(screen.getByText('Ada')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to app' }).getAttribute('href')).toBe('/home')
  })

  it('ignores unsafe backHref and logoUrl values', async () => {
    const { container } = render(
      <AdminPanel
        client={{ waitlist: fakeApi() as unknown as WaitlistApi }}
        backHref={'java\tscript:alert(1)'}
        branding={{ appName: 'Acme', logoUrl: 'data:image/svg+xml;base64,PHN2Zz4=' }}
      />,
    )
    await screen.findByText('person1@example.com')
    expect(screen.queryByRole('link', { name: 'Back to app' })).toBeNull()
    expect(container.querySelector('img')).toBeNull()
  })

  it('approves one entry straight from its row', async () => {
    const api = fakeApi()
    panel(api)
    const row = (await screen.findByText('person1@example.com')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(api.approve).toHaveBeenCalledWith('id-1'))
    expect(await screen.findByText('Approved person1@example.com')).toBeTruthy()
    // Approved entries have no approve button: only pending ones do.
    const approvedRow = screen.getByText('person3@example.com').closest('tr')!
    expect(within(approvedRow).queryByRole('button', { name: 'Approve' })).toBeNull()
  })

  it('bulk-approves the selection after a confirmation, then reports the result', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person1@example.com' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person2@example.com' }))
    const toolbar = screen.getByRole('toolbar', { name: 'Bulk actions' })
    expect(within(toolbar).getByText('2')).toBeTruthy()
    expect(within(toolbar).getByText('selected')).toBeTruthy()

    await userEvent.click(within(toolbar).getByRole('button', { name: 'Approve' }))
    expect(api.bulkApprove).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Approve 2 people?')).toBeTruthy()
    expect(within(dialog).getByText('They move to approved right away.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(api.bulkApprove).toHaveBeenCalledWith(['id-1', 'id-2']))
    expect(await screen.findByText('2 approved')).toBeTruthy()
  })

  it('says up front how many of the selection will be skipped and reports the partial result', async () => {
    const api = fakeApi({
      bulkApprove: vi.fn(() =>
        ok({
          updated: [entries[0]],
          skipped: [{ id: 'id-3', status: 'approved' }],
          notFound: [],
        }),
      ),
    })
    panel(api)
    await screen.findByText('person1@example.com')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person1@example.com' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person3@example.com' }))

    const toolbar = screen.getByRole('toolbar')
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Approve' }))
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('1 can be approved. 1 will be skipped, not pending.'),
    ).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('1 approved')).toBeTruthy()
    expect(await screen.findByText('1 skipped, not pending')).toBeTruthy()
  })

  it('offers only bulk actions for a multi-selection and runs them on every id', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all rows on this page' }))

    const toolbar = screen.getByRole('toolbar')
    expect(within(toolbar).queryByRole('button', { name: 'Send once' })).toBeNull()
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Log contact' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Log contact: 3 people?')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Log contact' }))

    await waitFor(() =>
      expect(api.runAction).toHaveBeenCalledWith('log-contact', ['id-1', 'id-2', 'id-3']),
    )
    expect(await screen.findByText('Log contact: 3 done')).toBeTruthy()
  })

  it('splits a selection larger than maxBatchSize into several requests and reports once', async () => {
    const api = fakeApi({ config: vi.fn(() => ok({ ...configFixture, maxBatchSize: 2 })) })
    panel(api)
    await screen.findByText('person1@example.com')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all rows on this page' }))
    await userEvent.click(
      within(screen.getByRole('toolbar')).getByRole('button', { name: 'Approve' }),
    )
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }),
    )

    expect(await screen.findByText('3 approved')).toBeTruthy()
    expect(api.bulkApprove).toHaveBeenCalledTimes(2)
    expect(api.bulkApprove).toHaveBeenNthCalledWith(1, ['id-1', 'id-2'])
    expect(api.bulkApprove).toHaveBeenNthCalledWith(2, ['id-3'])
  })

  it('keeps the result of the batches that ran when a later batch fails', async () => {
    const api = fakeApi({
      config: vi.fn(() => ok({ ...configFixture, maxBatchSize: 2 })),
      runAction: vi
        .fn()
        .mockImplementationOnce((_: string, ids: string[]) =>
          ok({ results: ids.map((id) => ({ id, ok: true })) }),
        )
        .mockImplementationOnce(() => failure(401, 'Session expired')),
    })
    panel(api)
    await screen.findByText('person1@example.com')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all rows on this page' }))
    await userEvent.click(
      within(screen.getByRole('toolbar')).getByRole('button', { name: 'Log contact' }),
    )
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Log contact' }),
    )

    expect(await screen.findByText('Session expired')).toBeTruthy()
    expect(await screen.findByText('Log contact: 2 done')).toBeTruthy()
    expect(api.runAction).toHaveBeenCalledTimes(2)
  })

  it('reports an action that failed for some entries', async () => {
    const api = fakeApi({
      runAction: vi.fn(() =>
        Promise.resolve({
          data: { results: [{ id: 'id-1', ok: false, error: 'Mailbox full' }] },
          error: null,
        }),
      ),
    })
    panel(api)
    const row = (await screen.findByText('person1@example.com')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: 'Send once' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Runs “Send once” for person1@example.com.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send once' }))

    expect(await screen.findByText('Mailbox full')).toBeTruthy()
    expect(api.runAction).toHaveBeenCalledWith('send-once', ['id-1'])
  })

  it('rejects one entry only after a confirmation that names the person', async () => {
    const api = fakeApi({
      reject: undefined,
      bulkReject: vi.fn(() => ok({ updated: [entries[0]], skipped: [], notFound: [] })),
    })
    panel(api)
    const row = (await screen.findByText('person1@example.com')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: 'Reject' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Reject this person?')).toBeTruthy()
    expect(within(dialog).getByText('person1@example.com will be marked as rejected.')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reject' }))

    await waitFor(() => expect(api.bulkReject).toHaveBeenCalledWith(['id-1']))
    expect(await screen.findByText('Rejected person1@example.com')).toBeTruthy()
  })

  it('filters by status through the backend, not in the browser', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')

    await userEvent.click(screen.getByRole('button', { name: /^Approved/ }))

    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'approved', offset: 0 }),
      ),
    )
    expect(screen.getByRole('button', { name: /^Approved/ }).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('sorts through the backend and searches after a pause', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')

    await userEvent.click(screen.getByRole('button', { name: 'Joined' }))
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ sortBy: 'createdAt', sortDirection: 'asc' }),
      ),
    )

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search by email' }), 'acme')
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'acme' })),
    )
    // Clearing brings the unfiltered list back.
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined })),
    )
  })

  it('warns when a bulk approval was saved but some hooks failed', async () => {
    const api = fakeApi({
      bulkApprove: vi.fn((ids: string[]) =>
        ok({
          updated: entries.filter((e) => ids.includes(e.id)),
          skipped: [],
          notFound: [],
          hookFailures: ids.map((id) => ({ id, hook: 'onApprove', error: 'mail down' })),
        }),
      ),
    })
    panel(api)
    await screen.findByText('person1@example.com')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person1@example.com' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select person2@example.com' }))
    const toolbar = screen.getByRole('toolbar', { name: 'Bulk actions' })
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Approve' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('2 hooks failed; the changes were saved')).toBeTruthy()
  })

  it('badges a failed hook and retries it from the drawer', async () => {
    const failed = entry(3, 'approved', {
      lastHookName: 'onApprove',
      lastHookStatus: 'failed',
      lastHookError: 'mail down',
    })
    const api = fakeApi({
      list: vi.fn(() => ok({ entries: [failed], total: 1, limit: 25, offset: 0 })),
      retryHook: vi.fn(() =>
        ok({ results: [{ id: 'id-3', hook: 'onApprove', ok: false, error: 'still down' }] }),
      ),
    })
    panel(api)
    const cell = await screen.findByText('person3@example.com')
    expect(within(cell.closest('tr')!).getByText('Hook failed')).toBeTruthy()

    await userEvent.click(cell)
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Hook failed')).toBeTruthy()
    expect(within(drawer).getByText('onApprove: mail down')).toBeTruthy()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Retry hook' }))

    await waitFor(() => expect(api.retryHook).toHaveBeenCalledWith(['id-3']))
    expect(await screen.findByText('onApprove failed again')).toBeTruthy()
    expect(screen.getByText('still down')).toBeTruthy()
  })

  it('opens a drawer with the details of a row', async () => {
    panel(fakeApi())
    const cell = await screen.findByText('person1@example.com')
    await userEvent.click(cell)

    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Position #1, joined Oct 1')).toBeTruthy()
    expect(within(drawer).getByText('Acme')).toBeTruthy()
    expect(within(drawer).getByRole('button', { name: 'Approve' })).toBeTruthy()
  })

  it('exports every page of the current filter as CSV', async () => {
    const created: Blob[] = []
    URL.createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob)
      return 'blob:test'
    })
    URL.revokeObjectURL = vi.fn()
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))

    expect(await screen.findByText('Exported 3 entries')).toBeTruthy()
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 200, offset: 0 }))
    const text = await created[0]!.text()
    expect(text.split('\r\n')[0]).toBe('Email,Status,#,Company,Seats,Source,Lang,Joined,Decided')
    expect(text).toContain('person1@example.com,pending,1,Acme,12,landing,en,')
  })

  it('invites the first sign-up: an empty list offers the embed code', async () => {
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    panel(
      fakeApi({
        list: vi.fn(() => ok({ entries: [], total: 0, limit: 25, offset: 0 })),
        stats: vi.fn(() => ok({ total: 0, pending: 0, approved: 0, rejected: 0, completed: 0 })),
      }),
    )
    expect(await screen.findByText('No one has joined yet')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Copy embed code' }))

    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toContain('<WaitlistForm />')
    expect(await screen.findByText('Embed code copied')).toBeTruthy()
  })

  it('says so when no entry matches the filters', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')
    const list = api.list as ReturnType<typeof vi.fn>
    list.mockImplementation(() => ok({ entries: [], total: 0, limit: 25, offset: 0 }))

    await userEvent.click(screen.getByRole('button', { name: /^Rejected/ }))

    expect(await screen.findByText('No matches')).toBeTruthy()
  })

  it('shows no section when the backend does not have the add-on', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(404)) }))
    expect(await screen.findByText('No add-ons installed')).toBeTruthy()
    expect(screen.getByText(/plugins: \[waitlist\(\), earlyAccess\(\)\]/)).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('offers no decision to a role that may only read', async () => {
    const config = vi.fn(() => ok({ ...configFixture, actions: [], operations: ['waitlist.read'] }))
    panel(fakeApi({ config }))
    await screen.findByText('person1@example.com')
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    await userEvent.click(screen.getByText('person1@example.com'))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).queryByRole('button', { name: /Approve|Reject/ })).toBeNull()
  })

  const denied = () =>
    Promise.resolve({
      data: null,
      error: { status: 403, code: 'OPERATION_DENIED', message: 'Your role does not allow it' },
    })

  it('hides only the module this role may not open', async () => {
    render(
      <AdminPanel
        client={{
          waitlist: fakeApi() as unknown as WaitlistApi,
          people: { config: denied } as never,
        }}
      />,
    )
    expect(await screen.findByText('person1@example.com')).toBeTruthy()
    const nav = screen.getByRole('navigation')
    expect(within(nav).queryByRole('button', { name: /People/ })).toBeNull()
    expect(screen.queryByText('You don’t have admin access')).toBeNull()
  })

  it('says so when the role may open no installed module', async () => {
    panel(fakeApi({ config: vi.fn(denied) }))
    expect(await screen.findByText('Nothing to manage yet')).toBeTruthy()
    expect(screen.queryByText('No add-ons installed')).toBeNull()
  })

  it.each([
    [401, 'Sign in to continue'],
    [403, 'You don’t have admin access'],
  ])('explains a %s instead of showing an empty panel', async (status, title) => {
    panel(fakeApi({ config: vi.fn(() => failure(status)) }))
    expect(await screen.findByText(title)).toBeTruthy()
  })

  it('shows the reason of the policy that denied a 403', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'Access policy denied', 'email-domains')) }))
    expect(await screen.findByText('You don’t have admin access')).toBeTruthy()
    expect(screen.getByText('Your email domain is not allowed.')).toBeTruthy()
  })

  it('shows the reason in Spanish', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'x', 'admin-since')) }), 'es')
    expect(await screen.findByText('Tu cuenta no es administradora.')).toBeTruthy()
  })

  it('falls back to the generic text for a policy without a reason string', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'x', 'ops-hours')) }))
    expect(await screen.findByText('Ask an admin of Acme Admin to add your account.')).toBeTruthy()
  })

  it('shows a server failure with a retry that recovers', async () => {
    const config = vi
      .fn()
      .mockImplementationOnce(() => failure(500, 'Database is down'))
      .mockImplementation(() => Promise.resolve({ data: configFixture, error: null }))
    panel(fakeApi({ config }))

    expect(await screen.findByText('Database is down')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('person1@example.com')).toBeTruthy()
    expect(config).toHaveBeenCalledTimes(2)
  })

  it('speaks Spanish when asked to', async () => {
    panel(fakeApi(), 'es')
    expect(await screen.findByText('person1@example.com')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Aprobar' }).length).toBeGreaterThan(0)
    expect(screen.getByPlaceholderText('Buscar por correo')).toBeTruthy()
  })
})
