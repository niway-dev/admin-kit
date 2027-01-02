// @vitest-environment jsdom
import type { Banner, BannersApi, BannersConfig } from '@admin-kit/banners/client'
import type { PeopleApi } from '@admin-kit/people/client'
import type { WaitlistApi } from '@admin-kit/waitlist/client'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminKitProvider, ThemeRoot, ToastProvider } from '@admin-kit/ui'
import { BannersSection } from './banners-section'
import { AdminPanel } from './panel'

afterEach(cleanup)

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failed = (status: number, code = 'FAILED', message = 'The server said no') =>
  Promise.resolve({ data: null, error: { status, code, message } })

const config: BannersConfig = {
  contractVersion: 1,
  models: {},
  tones: ['info', 'success', 'warning', 'critical'],
  audiences: ['everyone', 'signed-in', 'signed-out', 'segment'],
  segmentsAvailable: true,
}

const content: Banner['draft'] = {
  title: 'The new editor is ready',
  body: 'Try it.',
  cta: { label: 'Open', href: '/editor' },
  tone: 'info',
  priority: 0,
  paths: [],
  audience: 'segment',
  segmentId: 'beta',
  startsAt: null,
  endsAt: null,
}

const banner = (extra: Partial<Banner> = {}): Banner => ({
  id: 'b1',
  state: 'published',
  status: 'live',
  revision: 1,
  version: 2,
  draft: content,
  published: content,
  hasUnpublishedChanges: false,
  publishedAt: '2027-01-01T00:00:00.000Z',
  updatedAt: '2027-01-01T00:00:00.000Z',
  ...extra,
})

function bannersApi(overrides: Partial<Record<keyof BannersApi, unknown>> = {}) {
  return {
    config: vi.fn(() => ok(config)),
    list: vi.fn(() => ok({ banners: [banner()], now: '2027-01-01T00:00:00.000Z' })),
    create: vi.fn((draft) =>
      ok(banner({ state: 'draft', status: 'draft', version: 1, draft, published: null })),
    ),
    update: vi.fn((_target, draft) => ok(banner({ version: 3, draft }))),
    publish: vi.fn(() => ok(banner({ status: 'scheduled', version: 2 }))),
    withdraw: vi.fn(() => ok(banner({ state: 'withdrawn', status: 'withdrawn' }))),
    archive: vi.fn(() => ok(banner({ state: 'archived', status: 'archived' }))),
    ...overrides,
  } as unknown as BannersApi & Record<keyof BannersApi, ReturnType<typeof vi.fn>>
}

const peopleApi = (segments: () => Promise<unknown>) =>
  ({ segments: vi.fn(segments) }) as unknown as PeopleApi

const beta = () => ok({ segments: [{ id: 'beta', name: 'Beta', search: '' }] })

function renderSection(api: BannersApi, people = peopleApi(beta), settings = config) {
  return render(
    <AdminKitProvider client={{ banners: api }}>
      <ThemeRoot>
        <ToastProvider closeLabel="Close">
          <BannersSection api={api} config={settings} people={people} />
        </ToastProvider>
      </ThemeRoot>
    </AdminKitProvider>,
  )
}

describe('BannersSection', () => {
  it('writes an announcement, previews it for Beta and schedules what is on screen', async () => {
    const api = bannersApi({ list: vi.fn(() => ok({ banners: [], now: '' })) })
    renderSection(api)
    await userEvent.click(await screen.findByRole('button', { name: 'New banner' }))
    const drawer = await screen.findByRole('dialog')
    const field = (label: string | RegExp) => within(drawer).getByLabelText(label)

    await userEvent.type(field('Title'), 'The new editor is ready')
    await userEvent.type(field('Message'), 'Try it.')
    await userEvent.type(field('Link text (optional)'), 'Open')
    await userEvent.type(field('Link address'), '/editor')
    await userEvent.click(within(drawer).getByRole('combobox', { name: 'Audience' }))
    await userEvent.click(await screen.findByRole('option', { name: 'A saved segment' }))
    await userEvent.click(within(drawer).getByRole('combobox', { name: 'Segment' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Beta' }))
    await userEvent.type(field('Starts (UTC)'), '2099-01-02T10:00')

    const preview = within(drawer).getByRole('region', { name: 'Preview' })
    expect(within(preview).getByText('Visible to Beta members only')).toBeTruthy()
    expect(within(preview).getByText('All times are UTC.')).toBeTruthy()
    expect(within(preview).getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/editor')

    await userEvent.click(within(drawer).getByRole('button', { name: 'Schedule' }))
    await waitFor(() => expect(api.publish).toHaveBeenCalledTimes(1))
    expect(api.create).toHaveBeenCalledWith({
      ...content,
      startsAt: '2099-01-02T10:00:00.000Z',
    })
    // Publish uses the version the save returned.
    expect(api.publish.mock.calls[0]![0]).toMatchObject({ id: 'b1', version: 1 })
  })

  it('lists a banner with an unreadable draft so it can be taken down', async () => {
    const broken = banner({ draft: null, published: null })
    const api = bannersApi({ list: vi.fn(() => ok({ banners: [broken], now: '' })) })
    renderSection(api)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Unreadable banner' }))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByRole('alert').textContent).toContain('cannot be read')
    expect(within(drawer).getByRole('button', { name: 'Archive' })).toBeTruthy()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Withdraw' }))
    expect(api.withdraw.mock.calls[0]![0]).toMatchObject({ id: 'b1', version: 2 })
  })

  it('previews no link the server would refuse', async () => {
    renderSection(bannersApi({ list: vi.fn(() => ok({ banners: [], now: '' })) }))
    await userEvent.click(await screen.findByRole('button', { name: 'New banner' }))
    const drawer = await screen.findByRole('dialog')
    await userEvent.type(within(drawer).getByLabelText('Link text (optional)'), 'Open')
    const address = within(drawer).getByLabelText('Link address')
    const preview = within(drawer).getByRole('region', { name: 'Preview' })
    for (const href of ['http://example.com', 'editor', 'https://user:secret@example.com']) {
      await userEvent.clear(address)
      await userEvent.type(address, href)
      expect(within(preview).queryByRole('link'), href).toBeNull()
    }
    await userEvent.clear(address)
    await userEvent.type(address, 'https://example.com')
    expect(within(preview).getByRole('link', { name: 'Open' })).toBeTruthy()
  })

  it('says when someone else changed the banner, and loads the latest', async () => {
    const api = bannersApi({
      update: vi.fn(() => failed(409, 'BANNER_CHANGED')),
    })
    renderSection(api)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit The new editor is ready' }),
    )
    let drawer = await screen.findByRole('dialog')
    await userEvent.type(within(drawer).getByLabelText('Title'), '!')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Save draft' }))
    expect(await within(drawer).findByText('This banner changed since you opened it.')).toBeTruthy()

    api.list.mockImplementation(() =>
      ok({ banners: [banner({ version: 9, draft: { ...content, title: 'Theirs' } })], now: '' }),
    )
    await userEvent.click(within(drawer).getByRole('button', { name: 'Load the latest version' }))
    await waitFor(() => {
      drawer = screen.getByRole('dialog')
      expect(within(drawer).getByLabelText('Title')).toHaveProperty('value', 'Theirs')
    })
  })

  it('never calls a segment deleted while it is loading or unavailable', async () => {
    let resolve: (value: unknown) => void = () => {}
    const people = peopleApi(() => new Promise((done) => (resolve = done)))
    renderSection(bannersApi(), people)
    expect(await screen.findByText('Visible to segment members only')).toBeTruthy()
    expect(screen.queryByText(/Deleted segment/)).toBeNull()

    resolve({ data: { segments: [] }, error: null })
    expect(await screen.findByText(/Deleted segment/)).toBeTruthy()
  })

  it('retries the list and the segments after a request that never arrives', async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockImplementation(() => ok({ banners: [banner()], now: '' }))
    const segments = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockImplementation(beta)
    renderSection(bannersApi({ list }), peopleApi(segments))
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit The new editor is ready' }),
    )
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('The segments could not be loaded.')).toBeTruthy()
    await userEvent.click(within(drawer).getByRole('button', { name: 'Retry' }))
    expect(await within(drawer).findByText('Visible to Beta members only')).toBeTruthy()
  })

  it('offers a reader nothing to change', async () => {
    const api = bannersApi()
    renderSection(api, peopleApi(beta), { ...config, operations: ['banners.read'] })
    await userEvent.click(
      await screen.findByRole('button', { name: 'View The new editor is ready' }),
    )
    const drawer = await screen.findByRole('dialog')
    expect(screen.queryByRole('button', { name: 'New banner' })).toBeNull()
    for (const name of ['Save draft', 'Publish', 'Withdraw', 'Archive']) {
      expect(within(drawer).queryByRole('button', { name })).toBeNull()
    }
    expect(within(drawer).getByLabelText('Title')).toHaveProperty('disabled', true)
  })

  it('withdraws a published banner', async () => {
    const api = bannersApi()
    renderSection(api)
    await userEvent.click(
      await screen.findByRole('button', { name: 'Edit The new editor is ready' }),
    )
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw' }),
    )
    expect(api.withdraw.mock.calls[0]![0]).toMatchObject({ id: 'b1', version: 2 })
    // A toast is a dialog too, so ask for the drawer by name.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit banner' })).toBeNull())
  })
})

describe('AdminPanel and banners', () => {
  const waitlist = {
    config: () =>
      ok({
        model: 'waitlistEntry',
        statuses: ['pending'],
        fields: [],
        actions: [],
        maxBatchSize: 100,
      }),
    stats: () => ok({ total: 0, pending: 0 }),
    list: () => ok({ entries: [], total: 0, limit: 25, offset: 0 }),
  } as unknown as WaitlistApi

  it('leaves the section out, and everything else working, when the add-on is not installed', async () => {
    const api = bannersApi({ config: vi.fn(() => failed(404)) })
    render(<AdminPanel client={{ waitlist, banners: api }} />)
    expect(await screen.findByRole('button', { name: /Waitlist/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Banners' })).toBeNull()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('shows the section when the add-on answers', async () => {
    render(<AdminPanel client={{ waitlist, banners: bannersApi() }} />)
    await userEvent.click(await screen.findByRole('button', { name: 'Banners' }))
    expect(await screen.findByRole('button', { name: 'New banner' })).toBeTruthy()
  })
})
