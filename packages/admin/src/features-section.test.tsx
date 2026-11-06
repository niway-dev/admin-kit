// @vitest-environment jsdom
import type { FeaturesApi, FeaturesConfig } from '@admin-kit/features/client'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel } from './panel'

afterEach(cleanup)

const configFixture: FeaturesConfig = {
  models: { state: 'featureState', grant: 'featureGrant' },
  features: [
    { key: 'new-editor', default: false, labs: true },
    { key: 'bypass-login', default: true, labs: false },
  ],
  modes: ['on', 'off', 'targeted'],
}

const listed = [
  {
    key: 'new-editor',
    default: false,
    labs: true,
    mode: 'targeted',
    optInAllowed: false,
    grants: 2,
    optIns: 5,
    updatedBy: null,
    updatedAt: null,
  },
  {
    key: 'bypass-login',
    default: true,
    labs: false,
    mode: 'off',
    optInAllowed: false,
    grants: 0,
    optIns: 0,
    updatedBy: null,
    updatedAt: null,
  },
]

const people = [
  {
    id: 'g1',
    userId: 'u1',
    key: 'new-editor',
    source: 'granted',
    decidedBy: 'boss',
    createdAt: '2026-11-01T10:00:00.000Z',
    user: { id: 'u1', email: 'ada@example.com', name: 'Ada' },
  },
  {
    id: 'g2',
    userId: 'u2',
    key: 'new-editor',
    source: 'opt-in',
    decidedBy: 'u2',
    createdAt: '2026-11-02T10:00:00.000Z',
    user: { id: 'u2', email: 'bob@example.com', name: null },
  },
]

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failure = (status: number, message = 'nope') =>
  Promise.resolve({ data: null, error: { status, code: 'X', message } })

function fakeApi(overrides: Partial<Record<keyof FeaturesApi, unknown>> = {}) {
  const api = {
    me: vi.fn(),
    labs: vi.fn(),
    optIn: vi.fn(),
    config: vi.fn(() => ok(configFixture)),
    list: vi.fn(() => ok({ features: listed })),
    stats: vi.fn(() => ok({ total: 2, on: 0, off: 1, targeted: 1, grants: 2, optIns: 5 })),
    setState: vi.fn(() => ok({ state: {} })),
    grant: vi.fn(() => ok({ grant: people[0], changed: true })),
    revoke: vi.fn(() => ok({ revoked: true })),
    grants: vi.fn(() => ok({ grants: people, total: 2, limit: 50, offset: 0 })),
  }
  return { ...api, ...overrides } as typeof api
}

const panel = (api: ReturnType<typeof fakeApi>, locale?: 'es' | 'en') =>
  render(<AdminPanel client={{ features: api as unknown as FeaturesApi }} locale={locale} />)

const rowOf = async (key: string) => (await screen.findByText(key)).closest('tr')!

describe('Features section', () => {
  it('renders one row per registry key with its mode, grant and opt-in counts', async () => {
    panel(fakeApi())

    const editor = await rowOf('new-editor')
    expect(within(editor).getByText('Labs')).toBeTruthy()
    expect(within(editor).getByText('2')).toBeTruthy()
    expect(within(editor).getByText('5')).toBeTruthy()
    expect(
      within(editor).getByRole('combobox', { name: 'Mode of new-editor' }).textContent,
    ).toContain('Targeted')
    const banner = await rowOf('bypass-login')
    expect(
      within(banner).getByRole('combobox', { name: 'Mode of bypass-login' }).textContent,
    ).toContain('Off for everyone')
    expect(
      within(screen.getByRole('navigation')).getByRole('button', { name: 'Features' }),
    ).toBeTruthy()
  })

  it('saves a new mode, keeping the opt-in switch as it was', async () => {
    const api = fakeApi()
    panel(api)
    const row = await rowOf('new-editor')

    await userEvent.click(within(row).getByRole('combobox', { name: 'Mode of new-editor' }))
    await userEvent.click(await screen.findByRole('option', { name: 'On for everyone' }))

    await waitFor(() =>
      expect(api.setState).toHaveBeenCalledWith({
        key: 'new-editor',
        mode: 'on',
        optInAllowed: false,
      }),
    )
    expect(await screen.findByText('Saved new-editor')).toBeTruthy()
  })

  it('switches opt-in for a labs key and disables it for any other key', async () => {
    const api = fakeApi()
    panel(api)
    const row = await rowOf('new-editor')

    await userEvent.click(within(row).getByRole('checkbox', { name: 'Allow opt-in to new-editor' }))
    await waitFor(() =>
      expect(api.setState).toHaveBeenCalledWith({
        key: 'new-editor',
        mode: 'targeted',
        optInAllowed: true,
      }),
    )

    const other = await rowOf('bypass-login')
    const box = within(other).getByRole('checkbox', { name: 'Allow opt-in to bypass-login' })
    expect(box.hasAttribute('disabled') || box.getAttribute('aria-disabled') === 'true').toBe(true)
  })

  it('shows the error and reloads the truth when saving fails', async () => {
    const api = fakeApi({ setState: vi.fn(() => failure(400, 'Not a labs feature')) })
    panel(api)
    const row = await rowOf('new-editor')

    await userEvent.click(within(row).getByRole('combobox', { name: 'Mode of new-editor' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Off for everyone' }))

    expect(await screen.findByText('Not a labs feature')).toBeTruthy()
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(1))
  })

  it('opens a drawer with the people, grants by email and revokes a grant', async () => {
    const api = fakeApi()
    panel(api)
    const row = await rowOf('new-editor')

    await userEvent.click(within(row).getByRole('button', { name: 'Manage people' }))
    const drawer = await screen.findByRole('dialog')
    expect(await within(drawer).findByText('ada@example.com')).toBeTruthy()
    expect(api.grants).toHaveBeenCalledWith('new-editor', expect.anything())
    expect(within(drawer).getByText('Opted in')).toBeTruthy()

    await userEvent.type(within(drawer).getByLabelText('Email of the person'), 'cy@example.com')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Grant access' }))
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith({ key: 'new-editor', email: 'cy@example.com' }),
    )

    const adaRow = within(drawer).getByText('ada@example.com').closest('tr')!
    await userEvent.click(within(adaRow).getByRole('button', { name: 'Revoke' }))
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('new-editor', 'u1'))
    // an opt-in is the person's own choice: no revoke button on that row
    const bobRow = within(drawer).getByText('bob@example.com').closest('tr')!
    expect(within(bobRow).queryByRole('button', { name: 'Revoke' })).toBeNull()
  })

  it('rejects an invalid email before calling the backend', async () => {
    const api = fakeApi()
    panel(api)
    await userEvent.click(
      within(await rowOf('new-editor')).getByRole('button', { name: 'Manage people' }),
    )
    const drawer = await screen.findByRole('dialog')

    await userEvent.type(within(drawer).getByLabelText('Email of the person'), 'not-an-email')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Grant access' }))

    expect(await within(drawer).findByText('Enter a valid email address.')).toBeTruthy()
    expect(api.grant).not.toHaveBeenCalled()
  })

  it('shows no section when the backend does not have the add-on (404)', async () => {
    panel(fakeApi({ config: vi.fn(() => failure(404)) }))
    expect(await screen.findByText('No add-ons installed')).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it.each([
    [401, 'Sign in to continue'],
    [403, 'You don’t have admin access'],
  ])('explains a %s instead of an empty panel', async (status, title) => {
    panel(fakeApi({ config: vi.fn(() => failure(status)) }))
    expect(await screen.findByText(title)).toBeTruthy()
  })

  it('speaks Spanish when asked to', async () => {
    panel(fakeApi(), 'es')
    const row = await rowOf('new-editor')
    expect(within(row).getByRole('button', { name: 'Gestionar personas' })).toBeTruthy()
    expect(
      within(screen.getByRole('navigation')).getByRole('button', { name: 'Funciones' }),
    ).toBeTruthy()
  })
})
