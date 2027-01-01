// @vitest-environment jsdom
import type { EarlyAccessApi, EarlyAccessConfig } from '@admin-kit/early-access/client'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel } from './panel'

afterEach(cleanup)

const config: EarlyAccessConfig = {
  model: 'earlyAccess',
  features: ['cloud-beta', 'alpha'],
  statuses: ['pending', 'approved', 'rejected', 'revoked'],
  fields: [],
  actions: [{ id: 'log-entry', label: 'Log entry', bulk: true }],
  maxBatchSize: 100,
}

const entry = (n: number, feature: string, status: string, name: string | null, note?: string) => ({
  id: `e${n}`,
  userId: `user-${n}`,
  feature,
  status,
  note: note ?? null,
  requestKey: `user-${n}:${feature}`,
  createdAt: `2026-10-0${n}T10:00:00.000Z`,
  decidedAt: status === 'pending' ? null : `2026-10-0${n}T12:00:00.000Z`,
  user: { id: `user-${n}`, email: `user${n}@example.com`, name },
})

const entries = [
  entry(1, 'cloud-beta', 'pending', 'Ada Lovelace', 'We sync a lot'),
  entry(2, 'cloud-beta', 'approved', 'Grace Hopper'),
  entry(3, 'alpha', 'pending', null),
  entry(4, 'alpha', 'revoked', 'Linus T'),
]

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })

function fakeApi(overrides: Record<string, unknown> = {}) {
  return {
    status: vi.fn(),
    request: vi.fn(),
    config: vi.fn(() => ok(config)),
    list: vi.fn(() => ok({ entries, total: entries.length, limit: 200, offset: 0 })),
    stats: vi.fn(() => ok({ total: 4, pending: 2, approved: 1, rejected: 0, revoked: 1 })),
    approve: vi.fn(() => ok({ entry: entries[0] })),
    reject: vi.fn(),
    revoke: vi.fn(),
    grant: vi.fn(() => ok({ entry: entries[0], changed: true })),
    bulkApprove: vi.fn((ids: string[]) =>
      ok({ updated: entries.filter((e) => ids.includes(e.id)), skipped: [], notFound: [] }),
    ),
    bulkReject: vi.fn(),
    bulkRevoke: vi.fn(),
    runAction: vi.fn(),
    retryHook: vi.fn(),
    ...overrides,
  }
}

const panel = (api: ReturnType<typeof fakeApi>) =>
  render(<AdminPanel client={{ earlyAccess: api as unknown as EarlyAccessApi }} />)

describe('early access section', () => {
  it('shows the features, the status counts and one row per request', async () => {
    panel(fakeApi())

    expect(await screen.findByText('Ada Lovelace')).toBeTruthy()
    expect(screen.getByText('2 features, 1 people with access')).toBeTruthy()
    // The sidebar badge is the pending count from `stats`.
    expect(within(screen.getByRole('navigation')).getByRole('button').textContent).toContain('2')
    expect(screen.getByRole('button', { name: /All features/ }).textContent).toContain(
      '4 requests, 2 pending',
    )
    expect(screen.getByRole('button', { name: /cloud-beta/ }).textContent).toContain(
      '1 pending, 1 approved',
    )
    expect(screen.getByRole('tab', { name: /Pending/ }).textContent).toContain('2')
    // A person without a name falls back to the email.
    expect(screen.getAllByText('user3@example.com')).toHaveLength(2)
    // The backend has no auto-approve setting, so the panel offers none.
    expect(screen.queryByText('Auto-approve requests')).toBeNull()
  })

  it('narrows by feature, status and search without asking the backend again', async () => {
    const api = fakeApi()
    panel(api)
    await screen.findByText('Ada Lovelace')

    await userEvent.click(screen.getByRole('button', { name: /^alpha/ }))
    expect(screen.queryByText('Ada Lovelace')).toBeNull()
    expect(screen.getByText('Linus T')).toBeTruthy()

    await userEvent.click(screen.getByRole('tab', { name: /Revoked/ }))
    expect(screen.queryByText('user3@example.com')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /All features/ }))
    await userEvent.click(screen.getByRole('tab', { name: /^All/ }))
    await userEvent.type(screen.getByRole('searchbox'), 'grace')
    await waitFor(() => expect(screen.queryByText('Ada Lovelace')).toBeNull())
    expect(screen.getByText('Grace Hopper')).toBeTruthy()
    expect(api.list).toHaveBeenCalledTimes(1)
  })

  it('offers only what the server lets this role run', async () => {
    const api = fakeApi({
      config: vi.fn(() =>
        ok({ ...config, actions: [], operations: ['early-access.read', 'early-access.revoke'] }),
      ),
    })
    panel(api)
    const pendingRow = (await screen.findByText('Ada Lovelace')).closest('tr')!
    expect(screen.queryByRole('button', { name: 'Grant access' })).toBeNull()
    expect(within(pendingRow).queryByRole('button', { name: /Approve|Reject/ })).toBeNull()
    const approvedRow = screen.getByText('Grace Hopper').closest('tr')!
    expect(within(approvedRow).getByRole('button', { name: 'Revoke' })).toBeTruthy()
  })

  it('offers approve and reject for pending rows and revoke for approved ones', async () => {
    const api = fakeApi({
      revoke: undefined,
      bulkRevoke: vi.fn(() => ok({ updated: [entries[1]], skipped: [], notFound: [] })),
    })
    panel(api)
    const pendingRow = (await screen.findByText('Ada Lovelace')).closest('tr')!
    expect(within(pendingRow).getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(within(pendingRow).queryByRole('button', { name: 'Revoke' })).toBeNull()

    await userEvent.click(within(pendingRow).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(api.approve).toHaveBeenCalledWith('e1'))
    expect(await screen.findByText('Ada Lovelace now has access')).toBeTruthy()

    const approvedRow = screen.getByText('Grace Hopper').closest('tr')!
    await userEvent.click(within(approvedRow).getByRole('button', { name: 'Revoke' }))
    const dialog = await screen.findByRole('dialog', { name: 'Revoke access?' })
    expect(within(dialog).getByText('Revoke access?')).toBeTruthy()
    expect(
      within(dialog).getByText('Grace Hopper loses access to cloud-beta on their next request.'),
    ).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(api.bulkRevoke).toHaveBeenCalledWith(['e2']))
    expect(await screen.findByText('Access revoked')).toBeTruthy()
  })

  it.each([
    ['en', 'Select all rows', 'Select Ada Lovelace'],
    ['es', 'Seleccionar todas las filas', 'Seleccionar a Ada Lovelace'],
  ] as const)('names its table and checkboxes in %s', async (locale, all, row) => {
    render(
      <AdminPanel
        client={{ earlyAccess: fakeApi() as unknown as EarlyAccessApi }}
        locale={locale}
      />,
    )
    expect(await screen.findByRole('checkbox', { name: row })).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: all })).toBeTruthy()
    expect(screen.getByRole('table').getAttribute('aria-label')).toBeTruthy()
  })

  it('warns about the part of a bulk selection that will be skipped', async () => {
    const api = fakeApi({
      bulkApprove: vi.fn(() =>
        ok({
          updated: [entries[0]],
          skipped: [{ id: 'e2', status: 'approved' }],
          notFound: [],
        }),
      ),
    })
    panel(api)
    await screen.findByText('Ada Lovelace')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ada Lovelace' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Grace Hopper' }))

    const toolbar = screen.getByRole('toolbar', { name: 'Bulk actions' })
    expect(within(toolbar).getByRole('button', { name: 'Revoke' })).toBeTruthy()
    await userEvent.click(within(toolbar).getByRole('button', { name: 'Approve' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Approve 2 requests?')).toBeTruthy()
    expect(
      within(dialog).getByText('1 can be approved. 1 will be skipped, not pending.'),
    ).toBeTruthy()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('1 approved')).toBeTruthy()
    expect(await screen.findByText('1 skipped, not pending')).toBeTruthy()
    expect(api.bulkApprove).toHaveBeenCalledWith(['e1', 'e2'])
  })

  it('sends a bulk decision in batches of maxBatchSize and reports the total once', async () => {
    const api = fakeApi({ config: vi.fn(() => ok({ ...config, maxBatchSize: 1 })) })
    panel(api)
    await screen.findByText('Ada Lovelace')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ada Lovelace' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Grace Hopper' }))
    await userEvent.click(
      within(screen.getByRole('toolbar')).getByRole('button', { name: 'Approve' }),
    )
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }),
    )

    expect(await screen.findByText('2 approved')).toBeTruthy()
    expect(api.bulkApprove).toHaveBeenCalledTimes(2)
    expect(api.bulkApprove).toHaveBeenNthCalledWith(1, ['e1'])
    expect(api.bulkApprove).toHaveBeenNthCalledWith(2, ['e2'])
  })

  it('keeps the batches that ran when a later batch of a bulk decision fails', async () => {
    const api = fakeApi({
      config: vi.fn(() => ok({ ...config, maxBatchSize: 1 })),
      bulkApprove: vi
        .fn()
        .mockImplementationOnce(() => ok({ updated: [entries[0]], skipped: [], notFound: [] }))
        .mockImplementationOnce(() =>
          Promise.resolve({
            data: null,
            error: { status: 401, code: 'X', message: 'Session expired' },
          }),
        ),
    })
    panel(api)
    await screen.findByText('Ada Lovelace')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Ada Lovelace' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Grace Hopper' }))
    await userEvent.click(
      within(screen.getByRole('toolbar')).getByRole('button', { name: 'Approve' }),
    )
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }),
    )

    expect(await screen.findByText('Session expired')).toBeTruthy()
    expect(await screen.findByText('1 approved')).toBeTruthy()
    expect(api.bulkApprove).toHaveBeenCalledTimes(2)
  })

  it('opens a drawer with the details of a request', async () => {
    panel(fakeApi())
    await userEvent.click(await screen.findByText('Ada Lovelace'))

    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('user-1')).toBeTruthy()
    expect(within(drawer).getByText('We sync a lot', { selector: 'span' })).toBeTruthy()
    expect(within(drawer).getByRole('button', { name: 'Reject' })).toBeTruthy()
  })

  it('warns when an approval was saved but its hook failed', async () => {
    const api = fakeApi({
      approve: vi.fn(() => ok({ entry: entries[0], hookError: 'invite failed' })),
    })
    panel(api)
    const row = (await screen.findByText('Ada Lovelace')).closest('tr')!

    await userEvent.click(within(row).getByRole('button', { name: 'Approve' }))

    expect(await screen.findByText('onApprove failed; the change was saved')).toBeTruthy()
    expect(screen.getByText('invite failed')).toBeTruthy()
  })

  it('badges a failed hook and retries it from the drawer', async () => {
    const failed = {
      ...entries[1]!,
      lastHookName: 'onApprove',
      lastHookStatus: 'failed',
      lastHookError: 'invite failed',
    }
    const api = fakeApi({
      list: vi.fn(() => ok({ entries: [failed], total: 1, limit: 200, offset: 0 })),
      retryHook: vi.fn(() => ok({ results: [{ id: 'e2', hook: 'onApprove', ok: true }] })),
    })
    panel(api)
    const row = (await screen.findByText('Grace Hopper')).closest('tr')!
    expect(within(row).getByText('Hook failed')).toBeTruthy()

    await userEvent.click(within(row).getByText('Grace Hopper'))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Hook failed')).toBeTruthy()
    expect(within(drawer).getByText('onApprove: invite failed')).toBeTruthy()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Retry hook' }))

    await waitFor(() => expect(api.retryHook).toHaveBeenCalledWith(['e2']))
    expect(await screen.findByText('onApprove ran again')).toBeTruthy()
  })

  describe('grant access', () => {
    async function openDialog(api: ReturnType<typeof fakeApi>) {
      panel(api)
      await screen.findByText('Ada Lovelace')
      await userEvent.click(screen.getByRole('button', { name: 'Grant access' }))
      return await screen.findByRole('dialog', { name: 'Grant access' })
    }

    it('refuses an empty value and one that is neither an email nor an ID', async () => {
      const api = fakeApi()
      const dialog = await openDialog(api)

      await userEvent.click(within(dialog).getByRole('button', { name: 'Grant access' }))
      expect(await within(dialog).findByText('Enter an email or a user ID')).toBeTruthy()

      await userEvent.type(within(dialog).getByRole('textbox'), 'not an@email')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Grant access' }))
      expect(
        await within(dialog).findByText('That doesn’t look like an email or user ID'),
      ).toBeTruthy()
      expect(api.grant).not.toHaveBeenCalled()
    })

    it('grants by email on the chosen feature', async () => {
      const api = fakeApi()
      const dialog = await openDialog(api)

      await userEvent.type(within(dialog).getByRole('textbox'), 'new@example.com')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Grant access' }))

      await waitFor(() =>
        expect(api.grant).toHaveBeenCalledWith({ feature: 'cloud-beta', email: 'new@example.com' }),
      )
      expect(await screen.findByText('Access granted to new@example.com')).toBeTruthy()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Grant access' })).toBeNull())
    })

    it('grants by user ID, and keeps the dialog open with the backend error', async () => {
      const api = fakeApi({
        grant: vi.fn(() =>
          Promise.resolve({
            data: null,
            error: { status: 404, code: 'X', message: 'No such user' },
          }),
        ),
      })
      const dialog = await openDialog(api)

      await userEvent.type(within(dialog).getByRole('textbox'), 'user-77')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Grant access' }))

      await waitFor(() =>
        expect(api.grant).toHaveBeenCalledWith({ feature: 'cloud-beta', userId: 'user-77' }),
      )
      expect(await within(dialog).findByText('No such user')).toBeTruthy()
    })
  })
})
