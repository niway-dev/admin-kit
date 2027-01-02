// @vitest-environment jsdom
import type { FeedbackApi, FeedbackConfig, ListedFeedback } from '@admin-kit/feedback/client'
import { AdminKitProvider, FeedbackWidget } from '@admin-kit/ui/react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel } from './panel'

afterEach(cleanup)

const config: FeedbackConfig = {
  contractVersion: 1,
  models: { item: 'feedbackItem', vote: 'feedbackVote' },
  statuses: ['open', 'planned', 'in_progress', 'shipped', 'closed'],
  categories: ['Data'],
  limits: { title: 140, body: 2000 },
  counts: { total: 1, published: 0, unreviewed: 1 },
}

const idea: ListedFeedback = {
  id: 'f1',
  title: 'Export as CSV',
  body: 'Private words from Ada',
  category: 'Data',
  status: 'open',
  published: false,
  publicTitle: null,
  publicBody: null,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
  publishedAt: null,
  votes: 0,
  submitter: { id: 'u1', email: 'ada@example.com', name: 'Ada' },
}

const shared: ListedFeedback = {
  ...idea,
  published: true,
  publicTitle: 'CSV export',
  publicBody: 'Download your data.',
  publishedAt: '2026-11-02T10:00:00.000Z',
}

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failure = (status: number, message: string, code = 'FAILED') =>
  Promise.resolve({ data: null, error: { status, code, message } })

const publicItem = {
  id: 'f1',
  title: 'CSV export',
  body: 'Download your data.',
  category: 'Data',
  status: 'open' as const,
  votes: 0,
  voted: false,
}

const publicList = (over: Record<string, unknown> = {}) => ({
  items: [publicItem],
  total: 1,
  limit: 20,
  offset: 0,
  categories: ['Data'],
  signedIn: true,
  ...over,
})

function fakeApi(over: Record<string, unknown> = {}) {
  return {
    submit: vi.fn(() => ok({ ok: true as const })),
    public: vi.fn(() => ok(publicList())),
    vote: vi.fn((itemId: string, voted: boolean) => ok({ itemId, voted, votes: voted ? 1 : 0 })),
    config: vi.fn(() => ok(config)),
    list: vi.fn(() => ok({ items: [idea], total: 1, limit: 25, offset: 0 })),
    publish: vi.fn(() => ok(shared)),
    unpublish: vi.fn(() => ok(idea)),
    setStatus: vi.fn((_id: string, status: string) => ok({ ...idea, status })),
    ...over,
  } as unknown as FeedbackApi
}

async function openPanel(api = fakeApi()) {
  render(<AdminPanel client={{ feedback: api }} />)
  await screen.findByText('Export as CSV')
  return api
}

async function openDetail(api = fakeApi()) {
  await openPanel(api)
  await userEvent.click(screen.getByText('Export as CSV'))
  return { api, drawer: await screen.findByRole('dialog') }
}

describe('the feedback section', () => {
  it('lists the inbox and shows the private submission in the detail', async () => {
    const { drawer } = await openDetail()
    expect(within(drawer).getByText('Private words from Ada')).toBeDefined()
    expect(within(drawer).getByText('ada@example.com')).toBeDefined()
    expect(within(drawer).getByRole('button', { name: 'Publish…' })).toBeDefined()
    expect(within(drawer).queryByRole('button', { name: 'Unpublish' })).toBeNull()
  })

  it('publishes only after the public wording was previewed', async () => {
    const { api, drawer } = await openDetail()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Publish…' }))
    const title = await screen.findByRole('textbox', { name: 'Public title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'CSV export')
    const body = screen.getByRole('textbox', { name: 'Public description' })
    await userEvent.clear(body)
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByText('Add a title and a description.')).toBeDefined()
    await userEvent.type(body, 'Download your data.')
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(await screen.findByText('This is what people will see')).toBeDefined()
    expect(api.publish).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() =>
      expect(api.publish).toHaveBeenCalledWith({
        id: 'f1',
        title: 'CSV export',
        body: 'Download your data.',
      }),
    )
  })

  it('changes the status from the detail', async () => {
    const { api, drawer } = await openDetail()
    await userEvent.click(within(drawer).getByRole('combobox', { name: 'Status of Export as CSV' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Shipped' }))
    await waitFor(() => expect(api.setStatus).toHaveBeenCalledWith('f1', 'shipped'))
  })

  it('unpublishes only after confirming', async () => {
    const api = fakeApi({
      list: vi.fn(() => ok({ items: [shared], total: 1, limit: 25, offset: 0 })),
    })
    const { drawer } = await openDetail(api)
    await userEvent.click(within(drawer).getByRole('button', { name: 'Unpublish' }))
    expect(api.unpublish).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('button', { name: 'Unpublish' }))
    await waitFor(() => expect(api.unpublish).toHaveBeenCalledWith('f1'))
  })

  it('offers only what the server lets this role run', async () => {
    const { drawer } = await openDetail(
      fakeApi({ config: vi.fn(() => ok({ ...config, operations: ['feedback.read'] })) }),
    )
    expect(within(drawer).queryByRole('combobox')).toBeNull()
    expect(within(drawer).queryByRole('button', { name: /Publish/ })).toBeNull()
  })

  it('says the inbox is empty', async () => {
    render(
      <AdminPanel
        client={{
          feedback: fakeApi({
            list: vi.fn(() => ok({ items: [], total: 0, limit: 25, offset: 0 })),
          }),
        }}
      />,
    )
    expect(await screen.findByText('The inbox is empty')).toBeDefined()
  })

  it('shows why the list failed, and retries', async () => {
    let failed = false
    const list = vi.fn(() => {
      if (failed) return ok({ items: [idea], total: 1, limit: 25, offset: 0 })
      failed = true
      return failure(500, 'Database unavailable')
    })
    render(<AdminPanel client={{ feedback: fakeApi({ list }) }} />)
    expect(await screen.findByText('Database unavailable')).toBeDefined()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Export as CSV')).toBeDefined()
  })

  it('is absent, without an error, when the backend lacks the module', async () => {
    const api = fakeApi({ config: vi.fn(() => failure(404, 'Not found')) })
    render(<AdminPanel client={{ feedback: api }} />)
    await waitFor(() => expect(api.config).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull())
    expect(screen.queryByText('Not found')).toBeNull()
    expect(screen.queryByText('Export as CSV')).toBeNull()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('leaves a host section called feedback to the host', async () => {
    render(
      <AdminPanel
        client={{ feedback: fakeApi() }}
        sections={[{ id: 'feedback', title: 'Ours', render: () => <p>host inbox</p> }]}
      />,
    )
    expect(await screen.findByText('host inbox')).toBeDefined()
    expect(screen.queryByText('Export as CSV')).toBeNull()
  })
})

function renderWidget(api: FeedbackApi) {
  render(
    <AdminKitProvider client={{ feedback: api }}>
      <FeedbackWidget />
    </AdminKitProvider>,
  )
}

describe('the feedback widget', () => {
  it('keeps the draft when sending fails, then confirms privately', async () => {
    let failed = false
    const submit = vi.fn(() => {
      if (failed) return ok({ ok: true as const })
      failed = true
      return failure(500, 'boom')
    })
    renderWidget(fakeApi({ submit }))
    const title = await screen.findByRole('textbox', { name: /What would you like to do/ })
    await userEvent.type(title, 'Export as CSV')
    await userEvent.type(screen.getByRole('textbox', { name: /Details/ }), 'For my accountant')
    await userEvent.click(screen.getByRole('button', { name: 'Send feedback' }))
    expect(await screen.findByText(/Your text is still here/)).toBeDefined()
    expect(title).toHaveProperty('value', 'Export as CSV')

    // Keyboard only: focus the button and press Enter.
    screen.getByRole('button', { name: 'Send feedback' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText('Thanks. Your idea is in the team’s inbox.')).toBeDefined()
    expect(submit).toHaveBeenCalledTimes(2)
  })

  it('sends the wanted vote state, never a toggle', async () => {
    const api = fakeApi()
    renderWidget(api)
    await userEvent.click(await screen.findByRole('button', { name: 'Vote for CSV export' }))
    expect(api.vote).toHaveBeenLastCalledWith('f1', true)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove vote from CSV export' }),
    )
    expect(api.vote).toHaveBeenLastCalledWith('f1', false)
  })

  it('disables voting on a closed idea', async () => {
    renderWidget(
      fakeApi({
        public: vi.fn(() => ok(publicList({ items: [{ ...publicItem, status: 'closed' }] }))),
      }),
    )
    expect(await screen.findByText('Voting is closed')).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Vote for/ })).toHaveProperty('disabled', true)
  })

  it('asks a visitor to sign in, and offers no form or vote', async () => {
    renderWidget(fakeApi({ public: vi.fn(() => ok(publicList({ signedIn: false }))) }))
    expect(await screen.findByText('Sign in to share an idea or vote.')).toBeDefined()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /^Vote for/ })).toBeNull()
  })

  it('renders nothing when the backend lacks the module', async () => {
    const api = fakeApi({ public: vi.fn(() => failure(404, 'Not found')) })
    renderWidget(api)
    await waitFor(() => expect(screen.queryByText('Share an idea')).toBeNull())
    expect(screen.queryByRole('textbox')).toBeNull()
  })
})
