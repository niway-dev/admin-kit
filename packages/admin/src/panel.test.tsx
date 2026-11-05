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
  it('lists the entries with one column per backend field and a button per backend action', async () => {
    panel(fakeApi())

    expect(await screen.findByText('person1@example.com')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Acme Admin' })).toBeTruthy()
    // Columns come from `config.fields`; no UI code mentions "Company" or "Seats".
    expect(screen.getByRole('columnheader', { name: /Company/ })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: /Seats/ })).toBeTruthy()
    expect(screen.getByText('Acme')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    // Each row gets every declared action as a button.
    expect(screen.getAllByRole('button', { name: 'Log contact' })).toHaveLength(3)
    expect(screen.getAllByRole('button', { name: 'Send once' })).toHaveLength(3)
  })

  it('approves one entry straight from its row', async () => {
    const api = fakeApi()
    panel(api)
    const row = (await screen.findByText('person1@example.com')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(api.approve).toHaveBeenCalledWith('id-1'))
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
    expect(screen.getByText('2 selected')).toBeTruthy()

    const toolbar = screen.getByRole('toolbar')
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Approve' }))
    expect(api.bulkApprove).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Approve 2 entries?')).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    await waitFor(() => expect(api.bulkApprove).toHaveBeenCalledWith(['id-1', 'id-2']))
    expect(await screen.findByText('Approved 2')).toBeTruthy()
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
    await userEvent.click(within(dialog).getByRole('button', { name: 'Log contact' }))

    await waitFor(() =>
      expect(api.runAction).toHaveBeenCalledWith('log-contact', ['id-1', 'id-2', 'id-3']),
    )
    expect(await screen.findByText('“Log contact” ran on 3')).toBeTruthy()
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
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send once' }))

    expect(await screen.findByText('Mailbox full')).toBeTruthy()
    expect(api.runAction).toHaveBeenCalledWith('send-once', ['id-1'])
  })

  it('filters by status through the backend, not in the browser', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('person1@example.com')

    await userEvent.click(screen.getByRole('tab', { name: /^Approved/ }))

    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: 'approved', offset: 0 }),
      ),
    )
  })

  it('shows no section when the backend does not have the add-on', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(404)) }))
    expect(await screen.findByText('Nothing is enabled yet')).toBeTruthy()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it.each([
    [401, 'Sign in to continue'],
    [403, 'Admin access is required'],
  ])('explains a %s instead of showing an empty panel', async (status, title) => {
    panel(fakeApi({ config: vi.fn(() => failure(status)) }))
    expect(await screen.findByText(title)).toBeTruthy()
  })

  it('shows the reason of the policy that denied a 403', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'Access policy denied', 'email-domains')) }))
    expect(await screen.findByText('Admin access is required')).toBeTruthy()
    expect(screen.getByText('Your email domain is not allowed.')).toBeTruthy()
  })

  it('shows the reason in Spanish', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'x', 'admin-since')) }), 'es')
    expect(await screen.findByText('Tu cuenta no es administradora.')).toBeTruthy()
  })

  it('falls back to the generic text for a policy without a reason string', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(403, 'x', 'ops-hours')) }))
    expect(
      await screen.findByText('Your account is signed in, but it is not an admin of this app.'),
    ).toBeTruthy()
  })

  it('shows a server failure with a retry that recovers', async () => {
    const config = vi
      .fn()
      .mockImplementationOnce(() => failure(500, 'Database is down'))
      .mockImplementation(() => Promise.resolve({ data: configFixture, error: null }))
    panel(fakeApi({ config }))

    expect(await screen.findByText('Database is down')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))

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
