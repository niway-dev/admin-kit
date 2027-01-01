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
    people: vi.fn((_q: string) =>
      ok({
        people: [
          { id: 'u1', email: 'ada@example.com', name: 'Ada' },
          { id: 'u2', email: 'bob@example.com', name: null },
          { id: 'u3', email: 'cy@example.com', name: 'Cy' },
        ],
      }),
    ),
    grants: vi.fn(() => ok({ grants: people, total: 2, limit: 50, offset: 0 })),
  }
  return { ...api, ...overrides } as typeof api
}

const panel = (api: ReturnType<typeof fakeApi>, locale?: 'es' | 'en') =>
  render(<AdminPanel client={{ features: api as unknown as FeaturesApi }} locale={locale} />)

const rowOf = async (key: string) => (await screen.findByText(key)).closest('tr')!

describe('Features section', () => {
  it.each([
    [['features.read'], false, false],
    [['features.read', 'features.grant'], true, false],
    [['features.read', 'features.revoke'], false, true],
  ] as const)('offers only what %j allows', async (operations, grant, revoke) => {
    const config = vi.fn(() => ok({ ...configFixture, operations: [...operations] }))
    panel(fakeApi({ config }))
    const row = await rowOf('new-editor')
    const mode = within(row).getByRole('combobox', { name: 'Mode of new-editor' })
    expect(mode.hasAttribute('disabled') || mode.hasAttribute('data-disabled')).toBe(true)
    await userEvent.click(within(row).getByRole('button', { name: 'Manage people' }))
    const drawer = await screen.findByRole('dialog')
    await within(drawer).findByText('ada@example.com')
    expect(within(drawer).queryByRole('button', { name: 'Grant access' }) !== null).toBe(grant)
    expect(within(drawer).queryByRole('button', { name: 'Revoke ada@example.com' }) !== null).toBe(
      revoke,
    )
  })

  it('renders one row per registry key with its mode, grant and opt-in counts', async () => {
    panel(fakeApi())

    const editor = await rowOf('new-editor')
    expect(await screen.findByRole('heading', { level: 1, name: 'Features' })).toBeTruthy()
    expect(screen.getByText('Flags declared in your code. Changes apply right away.')).toBeTruthy()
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

    expect(within(drawer).getByRole('list', { name: 'People with access' })).toBeTruthy()
    expect(within(drawer).getAllByRole('listitem')).toHaveLength(2)
    const adaRow = within(drawer)
      .getByText('ada@example.com')
      .closest<HTMLElement>('[role="listitem"]')!
    await userEvent.click(within(adaRow).getByRole('button', { name: 'Revoke ada@example.com' }))
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('new-editor', 'u1'))
    // an opt-in is the person's own choice: no revoke button on that row
    const bobRow = within(drawer)
      .getByText('bob@example.com')
      .closest<HTMLElement>('[role="listitem"]')!
    expect(within(bobRow).queryByRole('button', { name: /Revoke/ })).toBeNull()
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

  describe('when the backend can search for people', () => {
    const searchable = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
      fakeApi({ config: vi.fn(() => ok({ ...configFixture, peopleSearch: true })), ...overrides })

    async function openDrawer(api: ReturnType<typeof fakeApi>) {
      panel(api)
      await userEvent.click(
        within(await rowOf('new-editor')).getByRole('button', { name: 'Manage people' }),
      )
      const drawer = await screen.findByRole('dialog')
      await within(drawer).findByText('ada@example.com')
      return drawer
    }
    const search = (drawer: HTMLElement) => within(drawer).getByLabelText('Add a person')

    it('grants to the person picked from the results', async () => {
      const api = searchable()
      const drawer = await openDrawer(api)
      expect(within(drawer).queryByLabelText('Email of the person')).toBeNull()

      await userEvent.type(search(drawer), ' example ')
      const results = await within(drawer).findByRole('list', { name: 'People found' })
      expect(api.people.mock.calls).toEqual([['example']])
      // Ada has a grant; Bob only opted in, so an admin can still grant to him.
      expect(within(results).getByText('Added')).toBeTruthy()
      expect(within(results).queryByRole('button', { name: 'Add ada@example.com' })).toBeNull()
      expect(within(results).getByRole('button', { name: 'Add bob@example.com' })).toBeTruthy()

      await userEvent.click(within(results).getByRole('button', { name: 'Add cy@example.com' }))
      await waitFor(() =>
        expect(api.grant).toHaveBeenCalledWith({ key: 'new-editor', userId: 'u3' }),
      )
      expect(await screen.findByText('Granted new-editor to cy@example.com')).toBeTruthy()
      await waitFor(() => expect(api.grants).toHaveBeenCalledTimes(2))
      // The results stay, to add the next person.
      expect(within(drawer).getByRole('list', { name: 'People found' })).toBeTruthy()
    })

    it('does not search for one character', async () => {
      const api = searchable()
      const drawer = await openDrawer(api)
      await userEvent.type(search(drawer), 'a')
      await new Promise((resolve) => setTimeout(resolve, 350))
      expect(api.people).not.toHaveBeenCalled()
      expect(within(drawer).getByText('Type at least two characters.')).toBeTruthy()
    })

    it('says when no one matches and when the search failed', async () => {
      const findPeople = vi
        .fn()
        .mockImplementationOnce(() => ok({ people: [] }))
        .mockImplementation(() => failure(500, 'Directory is down'))
      const drawer = await openDrawer(searchable({ people: findPeople }))
      await userEvent.type(search(drawer), 'zed')
      expect(await within(drawer).findByText('No one matches.')).toBeTruthy()
      await userEvent.type(search(drawer), 'd')
      expect(await within(drawer).findByText('Directory is down')).toBeTruthy()
    })

    it('says so when the network fails', async () => {
      const findPeople = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
      const drawer = await openDrawer(searchable({ people: findPeople }))
      await userEvent.type(search(drawer), 'cy')
      expect(await within(drawer).findByText('The request failed')).toBeTruthy()
    })

    it('stops offering the people of the previous search while a new one runs', async () => {
      const drawer = await openDrawer(searchable())
      await userEvent.type(search(drawer), 'cy')
      await within(drawer).findByRole('button', { name: 'Add cy@example.com' })
      await userEvent.type(search(drawer), 'z')
      expect(within(drawer).queryByRole('button', { name: 'Add cy@example.com' })).toBeNull()
    })

    it('ignores the answer of a search that a newer one replaced', async () => {
      let answerFirst: (answer: unknown) => void = () => {}
      const person = (name: string) => ({ id: name, email: `${name}@example.com`, name: null })
      const findPeople = vi
        .fn()
        .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
        .mockImplementation(() => ok({ people: [person('new')] }))
      const drawer = await openDrawer(searchable({ people: findPeople }))
      await userEvent.type(search(drawer), 'ne')
      await waitFor(() => expect(findPeople).toHaveBeenCalledTimes(1))
      await userEvent.type(search(drawer), 'w')
      expect(await within(drawer).findByText('new@example.com')).toBeTruthy()
      answerFirst({ data: { people: [person('old')] }, error: null })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(within(drawer).queryByText('old@example.com')).toBeNull()
    })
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
