// @vitest-environment jsdom
import type { EarlyAccessApi, EarlyAccessConfig } from '@admin-kit/early-access/client'
import type { ListedPerson, PeopleApi, PeopleConfig } from '@admin-kit/people/client'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel } from './panel'

afterEach(cleanup)

const config: PeopleConfig = {
  contractVersion: 1,
  models: {},
  invitationsEnabled: false,
  invitationMode: 'open',
  signUpUrl: null,
  canSetStatus: false,
  actions: [],
  maxBatchSize: 2,
  tagsEnabled: true,
  segmentLimit: 1000,
  counts: {
    totalUsers: 3,
    activeUsers: 3,
    inactiveUsers: null,
    blockedUsers: 0,
    totalInvitations: null,
    pendingInvitations: null,
  },
}

const person = (id: string, name: string, tagIds: string[] = []): ListedPerson => ({
  id,
  email: `${name.toLowerCase()}@example.com`,
  name,
  status: 'active',
  createdAt: '2026-11-01T10:00:00.000Z',
  meta: null,
  tagIds,
})
const users = [person('u1', 'Ada', ['t1']), person('u2', 'Bob'), person('u3', 'Cleo')]

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failure = (status: number, message: string) =>
  Promise.resolve({ data: null, error: { status, code: 'X', message } })
const page = (rows: ListedPerson[], extra: object = {}) =>
  ok({ users: rows, total: rows.length, nextCursor: null, enrichError: false, ...extra })

function fakePeople(overrides: Record<string, unknown> = {}) {
  const api = {
    config: vi.fn(() => ok(config)),
    list: vi.fn((_query?: { tags?: string; search?: string }) => page(users)),
    tags: vi.fn((): unknown => ok({ tags: [{ id: 't1', name: 'Beta' }] })),
    segments: vi.fn(() =>
      ok({
        segments: [{ id: 's1', name: 'Active beta', status: 'active', search: '', tagIds: ['t1'] }],
      }),
    ),
    assignTags: vi.fn((_tags: string[], _users: string[]) =>
      ok({ assigned: 1, already: 0, notFound: [] }),
    ),
    unassignTags: vi.fn(() => ok({ removed: 1 })),
    createSegment: vi.fn(() => ok({ id: 's2' })),
    segmentTargets: vi.fn((): unknown =>
      ok({
        userIds: ['u1', 'u2', 'u9'],
        people: [
          { id: 'u1', name: 'Ada', email: 'ada@example.com' },
          { id: 'u2', name: 'Bob', email: 'bob@example.com' },
          { id: 'u9', name: null, email: 'zed@example.com' },
        ],
        total: 3,
      }),
    ),
  }
  return Object.assign(api, overrides) as typeof api
}

const earlyConfig: EarlyAccessConfig = {
  model: 'earlyAccessEntry',
  features: ['editor'],
  statuses: ['pending', 'approved', 'rejected', 'revoked'],
  fields: [],
  actions: [],
  maxBatchSize: 2,
  hasBulkGrant: true,
}

type GrantBody = { feature: string; userIds: string[] }
const outcomes = (ids: string[]) =>
  ids.map((userId) =>
    userId === 'u2'
      ? { userId, status: 'skipped' as const }
      : userId === 'u3' || userId === 'u9'
        ? { userId, status: 'failed' as const, error: 'No such user' }
        : { userId, status: 'granted' as const },
  )

function fakeEarlyAccess(config: Partial<EarlyAccessConfig> = {}) {
  return {
    config: vi.fn(() => ok({ ...earlyConfig, ...config })),
    stats: vi.fn(() => ok({ total: 0, pending: 0, approved: 0, rejected: 0, revoked: 0 })),
    list: vi.fn(() => ok({ entries: [], total: 0, nextCursor: null })),
    bulkGrant: vi.fn((body: GrantBody): Promise<unknown> =>
      ok({ results: outcomes(body.userIds) }),
    ),
  }
}

async function renderPanel(
  api = fakePeople(),
  early: ReturnType<typeof fakeEarlyAccess> | null = fakeEarlyAccess(),
) {
  render(
    <AdminPanel
      client={{
        people: api as unknown as PeopleApi,
        ...(early ? { earlyAccess: early as unknown as EarlyAccessApi } : {}),
      }}
    />,
  )
  if (early) await userEvent.click(await screen.findByRole('button', { name: /^People/ }))
  await screen.findByText('Ada')
  return { api, early }
}

const tick = (name: string) =>
  userEvent.click(screen.getByRole('checkbox', { name: `Select ${name}` }))
const toolbar = () => screen.getByRole('toolbar', { name: 'Bulk actions' })

describe('People tags, segments and bulk early access', () => {
  it('shows nothing new on a server without tags', async () => {
    const api = fakePeople({ config: vi.fn(() => ok({ ...config, tagsEnabled: undefined })) })
    await renderPanel(api)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Filter by tag' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Manage tags' })).toBeNull()
    expect(api.tags).not.toHaveBeenCalled()
  })

  it('adds tags to the selection in batches', async () => {
    const { api } = await renderPanel()
    for (const name of ['Ada', 'Bob', 'Cleo']) await tick(name)
    await userEvent.click(within(toolbar()).getByRole('button', { name: 'Add tags' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add tags' })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Beta' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add tags' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add tags' })).toBeNull())
    expect(api.assignTags.mock.calls).toEqual([
      [['t1'], ['u1', 'u2']],
      [['t1'], ['u3']],
    ])
  })

  it('confirms a grant for the selected people and shows who was skipped or failed', async () => {
    const { early } = await renderPanel()
    for (const name of ['Ada', 'Bob', 'Cleo']) await tick(name)
    await userEvent.click(within(toolbar()).getByRole('button', { name: 'Grant early access' }))
    const dialog = await screen.findByRole('dialog', { name: 'Grant early access' })
    expect(await within(dialog).findByText('Grant access to editor for 3 users?')).toBeDefined()
    expect(within(dialog).getByText(/won’t be added automatically/)).toBeDefined()
    expect(early!.bulkGrant).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Grant early access' }))
    expect(
      await within(dialog).findByText('1 granted, 1 already had access, 1 failed'),
    ).toBeDefined()
    const rows = within(dialog).getByRole('list', { name: 'Skipped and failed' })
    expect(within(rows).getByText('Bob')).toBeDefined()
    expect(within(rows).getByText('Failed: No such user')).toBeDefined()
    expect(early!.bulkGrant.mock.calls.map(([body]) => body)).toEqual([
      { feature: 'editor', userIds: ['u1', 'u2'] },
      { feature: 'editor', userIds: ['u3'] },
    ])
  })

  it('retries only the people a dropped connection left out', async () => {
    const early = fakeEarlyAccess()
    early.bulkGrant
      .mockImplementationOnce((body) => ok({ results: outcomes(body.userIds) }))
      .mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
    await renderPanel(fakePeople(), early)
    for (const name of ['Ada', 'Bob', 'Cleo']) await tick(name)
    await userEvent.click(within(toolbar()).getByRole('button', { name: 'Grant early access' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Grant early access' }))
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      '1 people were not processed: Failed to fetch',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    expect(
      await within(dialog).findByText('1 granted, 1 already had access, 1 failed'),
    ).toBeDefined()
    expect(early.bulkGrant).toHaveBeenLastCalledWith({ feature: 'editor', userIds: ['u3'] })
  })

  it('reads a stable snapshot for everyone matching, with Retry when that fails', async () => {
    const api = fakePeople()
    api.segmentTargets.mockImplementationOnce(() => failure(409, 'Narrow the filter'))
    const { early } = await renderPanel(api)
    await userEvent.click(screen.getByRole('combobox', { name: 'Segment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Active beta' }))
    const everyone = await screen.findByRole('button', {
      name: 'Grant early access to all matches',
    })
    await waitFor(() => expect(everyone).toHaveProperty('disabled', false))
    await userEvent.click(everyone)
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Narrow the filter')).toBeDefined()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Retry' }))
    expect(await within(dialog).findByText('Grant access to editor for 3 users?')).toBeDefined()
    expect(api.segmentTargets).toHaveBeenLastCalledWith({ status: 'active', tags: 't1' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Grant early access' }))
    expect(await within(dialog).findByText('zed@example.com')).toBeDefined()
    expect(early!.bulkGrant).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['Early Access is not installed', null],
    ['the server has no bulk grant', fakeEarlyAccess({ hasBulkGrant: undefined })],
    ['the admin may not grant', fakeEarlyAccess({ operations: ['early-access.read'] })],
  ])('offers no grant when %s', async (_name, early) => {
    await renderPanel(fakePeople(), early)
    await tick('Ada')
    expect(within(toolbar()).getByRole('button', { name: 'Add tags' })).toBeDefined()
    expect(within(toolbar()).queryByRole('button', { name: 'Grant early access' })).toBeNull()
  })

  it('offers no tag writes without people.tags', async () => {
    const api = fakePeople({
      config: vi.fn(() => ok({ ...config, operations: ['people.read'] })),
    })
    await renderPanel(api, null)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Manage tags' })).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Filter by tag' })).toBeDefined()
  })

  it('drops the selection when the filter changes, and ignores a late older answer', async () => {
    const api = fakePeople()
    let answerSlow = () => {}
    await renderPanel(api)
    await tick('Ada')
    api.list.mockImplementation((query) => {
      if (query?.search === 'sl') {
        return new Promise((resolve) => {
          answerSlow = () => resolve(page([person('u8', 'Stale')]) as never)
        })
      }
      return page([users[1]!])
    })
    const search = screen.getByRole('searchbox')
    await userEvent.type(search, 'sl')
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'sl' })),
    )
    // The rows on screen are from the old filter: they cannot be ticked.
    expect(screen.getByRole('checkbox', { name: 'Select Ada' }).hasAttribute('data-disabled')).toBe(
      true,
    )
    await userEvent.type(search, 'ow')
    await waitFor(() => expect(screen.queryByText('Ada')).toBeNull())
    answerSlow()
    await waitFor(() => expect(screen.getByText('Bob')).toBeDefined())
    expect(screen.queryByText('Stale')).toBeNull()
    expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
  })

  it('says results are incomplete and refuses a grant for all of them', async () => {
    const api = fakePeople({ list: vi.fn(() => page(users, { incomplete: true })) })
    await renderPanel(api)
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by tag' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Beta' }))
    expect(await screen.findByText('These results are incomplete')).toBeDefined()
    expect(
      screen.getByRole('button', { name: 'Grant early access to all matches' }),
    ).toHaveProperty('disabled', true)
  })

  it('shows a Retry when tags or the list cannot be reached', async () => {
    const api = fakePeople()
    api.tags.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')))
    await renderPanel(api)
    const banner = await screen.findByRole('alert')
    expect(within(banner).getByText('Couldn’t load tags and segments')).toBeDefined()
    await userEvent.click(within(banner).getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

    api.list.mockImplementationOnce(() => Promise.reject(new TypeError('Offline')))
    await userEvent.type(screen.getByRole('searchbox'), 'x')
    expect(await screen.findByText('Offline')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Ada')).toBeDefined()
  })

  it('saves the current filter as a segment', async () => {
    const { api } = await renderPanel()
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by tag' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Beta' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Save segment' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save segment' })
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Segment name' }), 'Testers')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save segment' })).toBeNull())
    expect(api.createSegment).toHaveBeenCalledWith({
      name: 'Testers',
      status: 'all',
      search: '',
      tagIds: ['t1'],
    })
  })

  const filterByBeta = async () => {
    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by tag' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Beta' }))
    await waitFor(() =>
      expect(
        screen.getByRole('checkbox', { name: 'Select Ada' }).hasAttribute('data-disabled'),
      ).toBe(false),
    )
  }

  it('does not act on the old filter while a typed search is still waiting', async () => {
    await renderPanel()
    await filterByBeta()
    const grant = () => screen.getByRole('button', { name: 'Grant early access to all matches' })
    const save = () => screen.getByRole('button', { name: 'Save segment' })
    await waitFor(() => expect(grant()).toHaveProperty('disabled', false))
    expect(save()).toHaveProperty('disabled', false)

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ada' } })
    expect(grant()).toHaveProperty('disabled', true)
    expect(save()).toHaveProperty('disabled', true)

    await waitFor(() => expect(grant()).toHaveProperty('disabled', false))
    expect(save()).toHaveProperty('disabled', false)
  })

  it.each([
    ['are still loading', () => new Promise(() => {})],
    ['could not be loaded', () => failure(500, 'Boom')],
  ])('calls no tag deleted while the tags %s', async (_name, answer) => {
    await renderPanel(fakePeople({ tags: vi.fn(answer) }))
    expect(screen.queryByText('Deleted tag')).toBeNull()
  })

  it('calls a tag deleted once the loaded tags do not have it', async () => {
    await renderPanel(fakePeople({ tags: vi.fn(() => ok({ tags: [] })) }))
    expect(await screen.findByText('Deleted tag')).toBeDefined()
  })

  const removeBeta = async () => {
    await userEvent.click(within(toolbar()).getByRole('button', { name: 'Remove tags' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove tags' })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Beta' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove tags' }))
    return dialog
  }

  it('drops the selection after removing a tag the filter requires', async () => {
    const { api } = await renderPanel()
    await filterByBeta()
    await tick('Ada')
    await removeBeta()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove tags' })).toBeNull())
    expect(api.unassignTags).toHaveBeenCalledWith(['t1'], ['u1'])
    expect(screen.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
  })

  it('still retries the same people when removing a filtered tag fails', async () => {
    const api = fakePeople()
    api.unassignTags.mockImplementationOnce(() => failure(500, 'Boom') as never)
    await renderPanel(api)
    await filterByBeta()
    await tick('Ada')
    const dialog = await removeBeta()
    expect(await within(dialog).findByText('Boom')).toBeDefined()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove tags' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove tags' })).toBeNull())
    expect(api.unassignTags).toHaveBeenLastCalledWith(['t1'], ['u1'])
  })

  it('keeps the selection after removing a tag the filter does not use', async () => {
    await renderPanel()
    await tick('Ada')
    await removeBeta()
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Remove tags' })).toBeNull())
    expect(screen.getByRole('toolbar', { name: 'Bulk actions' })).toBeDefined()
  })

  it('drops the selection after deleting a tag the filter requires', async () => {
    const api = fakePeople({ deleteTag: vi.fn(() => ok({ deleted: true })) })
    await renderPanel(api)
    await filterByBeta()
    await tick('Ada')
    await userEvent.click(screen.getByRole('button', { name: 'Manage tags' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Beta' }))
    const confirm = await screen.findByRole('dialog', { name: /^Delete.*Beta/ })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(screen.queryByRole('toolbar', { name: 'Bulk actions', hidden: true })).toBeNull(),
    )
  })
})
