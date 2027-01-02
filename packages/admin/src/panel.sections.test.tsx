// @vitest-environment jsdom
import type { PeopleApi } from '@admin-kit/people/client'
import { Toolbar, type AdminKitClient } from '@admin-kit/ui'
import type { WaitlistApi, WaitlistConfig } from '@admin-kit/waitlist/client'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AdminPanel, type AdminSection } from './panel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const config: WaitlistConfig = {
  model: 'waitlistEntry',
  statuses: ['pending', 'approved', 'rejected', 'completed'],
  fields: [],
  actions: [],
  maxBatchSize: 100,
}

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })
const failure = (status: number, message = 'nope') =>
  Promise.resolve({ data: null, error: { status, code: 'X', message } })

const waitlistApi = (overrides: Partial<Record<keyof WaitlistApi, unknown>> = {}) =>
  ({
    config: vi.fn(() => ok(config)),
    list: vi.fn(() => ok({ entries: [], total: 0, limit: 25, offset: 0 })),
    stats: vi.fn(() => ok({ total: 2, pending: 2, approved: 0, rejected: 0, completed: 0 })),
    ...overrides,
  }) as unknown as WaitlistApi

const withWaitlist = (overrides?: Parameters<typeof waitlistApi>[0]): AdminKitClient => ({
  waitlist: waitlistApi(overrides),
})
/** A backend without the add-on: its probe answers 404. */
const noAddons = (): AdminKitClient => withWaitlist({ config: vi.fn(() => failure(404)) })

function Counter({ name }: { name: string }) {
  const [count, setCount] = useState(0)
  return (
    <button type="button" onClick={() => setCount((n) => n + 1)}>
      {name} {count}
    </button>
  )
}

/** `render` calls a hook itself, which is only safe if the panel renders it as a component. */
const counterSection = <Id extends string>(id: Id, title: string): AdminSection<Id> => ({
  id,
  title,
  render: () => {
    const [count, setCount] = useState(0)
    return (
      <button type="button" onClick={() => setCount((n) => n + 1)}>
        {title} body {count}
      </button>
    )
  },
})

const invites: AdminSection<'invites'> = {
  id: 'invites',
  title: 'Invites',
  render: () => <p>Invites body</p>,
}
const audit: AdminSection<'audit'> = {
  id: 'audit',
  title: 'Audit',
  render: () => <p>Audit body</p>,
}

const nav = () => screen.getByRole('navigation')
const item = (name: RegExp) => within(nav()).getByRole('button', { name })
const current = () =>
  within(nav())
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-current') === 'page')?.textContent

describe('AdminPanel host sections', () => {
  it('lists them after the add-ons, with their title and badge, and renders the clicked one', async () => {
    render(
      <AdminPanel
        client={withWaitlist()}
        sections={[{ ...invites, icon: 'mail', badge: 7 }, audit]}
      />,
    )
    await screen.findByRole('navigation')
    expect(
      within(nav())
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['Waitlist2', 'Invites7', 'Audit'])
    expect(screen.queryByText('Invites body')).toBeNull()

    await userEvent.click(item(/Invites/))

    expect(screen.getByText('Invites body')).toBeTruthy()
    expect(current()).toBe('Invites7')
  })

  it.each([
    ['no add-on installed', noAddons],
    ['no add-on client at all', (): AdminKitClient => ({})],
  ])('shows them instead of the "no add-ons" screen with %s', async (_, client) => {
    render(<AdminPanel client={client()} sections={[invites]} />)
    expect(await screen.findByText('Invites body')).toBeTruthy()
    expect(screen.queryByText('No add-ons installed')).toBeNull()
  })

  it('keeps the "no add-ons" screen for an empty list', async () => {
    render(<AdminPanel client={noAddons()} sections={[]} />)
    expect(await screen.findByText('No add-ons installed')).toBeTruthy()
  })

  it('accepts a wide AdminSection list', async () => {
    const wide: AdminSection[] = [invites, audit]
    render(<AdminPanel client={noAddons()} sections={wide} section="audit" />)
    expect(await screen.findByText('Audit body')).toBeTruthy()
  })

  it('lets render use hooks and never carries state from one section to another', async () => {
    render(
      <AdminPanel
        client={noAddons()}
        sections={[counterSection('one', 'One'), counterSection('two', 'Two')]}
      />,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'One body 0' }))
    expect(screen.getByRole('button', { name: 'One body 1' })).toBeTruthy()

    await userEvent.click(item(/Two/))
    expect(screen.getByRole('button', { name: 'Two body 0' })).toBeTruthy()
  })

  it('does not carry state between two sections that render the same component', async () => {
    render(
      <AdminPanel
        client={noAddons()}
        sections={[
          { id: 'one', title: 'One', render: () => <Counter name="counter" /> },
          { id: 'two', title: 'Two', render: () => <Counter name="counter" /> },
        ]}
      />,
    )
    await userEvent.click(await screen.findByRole('button', { name: 'counter 0' }))
    await userEvent.click(item(/Two/))
    expect(screen.getByRole('button', { name: 'counter 0' })).toBeTruthy()
  })

  it.each(['waitlist', 'earlyAccess', 'features', 'kit-anything'])(
    'throws for the reserved id "%s"',
    (id) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(() =>
        render(<AdminPanel client={{}} sections={[{ id, title: 'T', render: () => null }]} />),
      ).toThrow(`"${id}" is reserved`)
    },
  )

  const ownPeople: AdminSection<'people'> = {
    id: 'people',
    title: 'Team',
    render: () => <p>Host people body</p>,
  }

  it('renders a host section called people when the add-on is absent', async () => {
    render(<AdminPanel client={noAddons()} sections={[ownPeople]} />)
    expect(await screen.findByText('Host people body')).toBeTruthy()
  })

  it('lets a host section called people replace the installed add-on', async () => {
    const api = {
      config: vi.fn(() => ok({ counts: { pendingInvitations: 0 } })),
      list: vi.fn(),
    }
    render(<AdminPanel client={{ people: api as unknown as PeopleApi }} sections={[ownPeople]} />)
    expect(await screen.findByText('Host people body')).toBeTruthy()
    expect(within(nav()).getAllByRole('button')).toHaveLength(1)
    expect(item(/Team/)).toBeTruthy()
    expect(api.list).not.toHaveBeenCalled()
  })

  it('throws for a duplicated id', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<AdminPanel client={{}} sections={[invites, invites]} />)).toThrow(
      '"invites" is used twice',
    )
  })

  it('reports a click and follows its own state when uncontrolled', async () => {
    const onSectionChange = vi.fn()
    render(
      <AdminPanel client={withWaitlist()} sections={[invites]} onSectionChange={onSectionChange} />,
    )
    await screen.findByRole('navigation')
    expect(onSectionChange).not.toHaveBeenCalled()

    await userEvent.click(item(/Invites/))

    expect(screen.getByText('Invites body')).toBeTruthy()
    expect(onSectionChange.mock.calls).toEqual([['invites']])
    await userEvent.click(item(/Waitlist/))
    expect(onSectionChange.mock.calls).toEqual([['invites'], ['waitlist']])
  })

  it('shows the controlled section and moves only when the host says so', async () => {
    const onSectionChange = vi.fn()
    const client = noAddons()
    const sections = [invites, audit]
    const view = render(
      <AdminPanel
        client={client}
        sections={sections}
        section="audit"
        onSectionChange={onSectionChange}
      />,
    )
    expect(await screen.findByText('Audit body')).toBeTruthy()

    await userEvent.click(item(/Invites/))
    expect(onSectionChange.mock.calls).toEqual([['invites']])
    expect(screen.getByText('Audit body')).toBeTruthy()

    view.rerender(
      <AdminPanel
        client={client}
        sections={sections}
        section="invites"
        onSectionChange={onSectionChange}
      />,
    )
    expect(screen.getByText('Invites body')).toBeTruthy()
    expect(onSectionChange).toHaveBeenCalledTimes(1)
  })

  it('goes back to the first section when a URL-backed host drops its section', async () => {
    const client = noAddons()
    const sections = [invites, audit]
    function Host() {
      const [section, setSection] = useState<'invites' | 'audit'>()
      return (
        <>
          <button type="button" onClick={() => setSection(undefined)}>
            back
          </button>
          <AdminPanel
            client={client}
            sections={sections}
            section={section}
            onSectionChange={(id) => setSection(id as 'invites' | 'audit')}
          />
        </>
      )
    }
    render(<Host />)
    await screen.findByRole('navigation')
    await userEvent.click(item(/Audit/))
    expect(screen.getByText('Audit body')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'back' }))

    expect(screen.getByText('Invites body')).toBeTruthy()
  })

  it('shows the first section for an unknown id, without touching the host URL', async () => {
    const onSectionChange = vi.fn()
    render(
      <AdminPanel
        client={withWaitlist()}
        sections={[invites]}
        // A section that is not there, e.g. an add-on this backend does not have.
        section="features"
        onSectionChange={onSectionChange}
      />,
    )
    await screen.findByRole('navigation')
    expect(current()).toBe('Waitlist2')
    expect(onSectionChange).not.toHaveBeenCalled()
  })

  it('covers the host sections while loading', () => {
    render(
      <AdminPanel
        client={withWaitlist({ config: vi.fn(() => new Promise(() => {})) })}
        sections={[invites]}
      />,
    )
    expect(screen.getByRole('status', { name: 'Loading…' })).toBeTruthy()
    expect(screen.queryByText('Invites body')).toBeNull()
  })

  it.each([
    [401, 'Sign in to continue'],
    [403, 'You don’t have admin access'],
  ])('covers the host sections on a %s', async (status, title) => {
    render(
      <AdminPanel
        client={{
          waitlist: waitlistApi({ config: vi.fn(() => failure(500, 'Database is down')) }),
          features: { config: vi.fn(() => failure(status)) } as never,
        }}
        sections={[invites]}
      />,
    )
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.queryByText('Invites body')).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it.each([
    ['an HTTP 500', () => failure(500, 'Database is down'), 'Database is down'],
    [
      'a request that never reaches the server',
      () => Promise.reject(new TypeError('Failed to fetch')),
      'The server didn’t respond. Check your connection and try again.',
    ],
  ])('keeps a failed add-on (%s) inside its own section', async (_, respond, message) => {
    const probe = vi
      .fn()
      .mockImplementationOnce(respond)
      .mockImplementation(() => ok(config))
    render(<AdminPanel client={withWaitlist({ config: probe })} sections={[invites]} />)

    await screen.findByRole('navigation')
    // The add-on keeps its sidebar entry, with no pending count.
    expect(current()).toBe('Waitlist')
    expect(screen.getByRole('heading', { name: 'Waitlist' })).toBeTruthy()
    expect(screen.getByText('Something went wrong')).toBeTruthy()
    expect(screen.getByText(message)).toBeTruthy()

    await userEvent.click(item(/Invites/))
    expect(screen.getByText('Invites body')).toBeTruthy()
    expect(screen.queryByText(message)).toBeNull()

    await userEvent.click(item(/Waitlist/))
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeTruthy()
    expect(current()).toBe('Waitlist2')
    expect(probe).toHaveBeenCalledTimes(2)
  })

  it('hides only the count when the stats request never reaches the server', async () => {
    render(
      <AdminPanel
        client={withWaitlist({
          stats: vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
        })}
        sections={[invites]}
        // The waitlist section, which asks for the stats again, stays unmounted.
        section="invites"
      />,
    )
    await screen.findByRole('navigation')
    expect(item(/Waitlist/).textContent).toBe('Waitlist')
  })
})

describe('retrying a failed add-on beside host sections', () => {
  const answer = (status: number, message?: string) => failure(status, message)

  /** Waitlist fails its first probe; the second one answers when the test says so. */
  function setup() {
    let respond: (value: unknown) => void = () => {}
    const probe = vi
      .fn()
      .mockImplementationOnce(() => answer(500, 'Database is down'))
      .mockImplementation(() => new Promise((resolve) => (respond = resolve)))
    const earlyAccess = vi.fn(() => failure(404))
    const client = {
      ...withWaitlist({ config: probe }),
      earlyAccess: { config: earlyAccess } as never,
    }
    const sections = [counterSection('invites', 'Invites')]
    const view = render(<AdminPanel client={client} sections={sections} />)
    return {
      view,
      sections,
      probe,
      earlyAccess,
      respond: (value: unknown) => act(async () => respond(await value)),
    }
  }
  const retryButton = () => screen.getByRole<HTMLButtonElement>('button', { name: /Retry/ })
  const clickRetry = async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  }

  it('keeps the panel up, with progress on the failed section only', async () => {
    const { probe, earlyAccess, respond } = setup()
    await clickRetry()

    expect(probe).toHaveBeenCalledTimes(2)
    // Add-ons that had answered are not asked again.
    expect(earlyAccess).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status', { name: 'Loading…' })).toBeNull()
    expect(screen.getByRole('navigation')).toBeTruthy()
    expect(retryButton().disabled).toBe(true)
    expect(retryButton().getAttribute('aria-busy')).toBe('true')

    await userEvent.click(item(/Invites/))
    await userEvent.click(screen.getByRole('button', { name: 'Invites body 0' }))
    await respond(ok(config))

    // The host section was never unmounted, and the add-on is back.
    expect(screen.getByRole('button', { name: 'Invites body 1' })).toBeTruthy()
    expect(item(/Waitlist/).textContent).toBe('Waitlist2')
  })

  it('shows the add-on once it answers', async () => {
    const { respond } = setup()
    await clickRetry()
    await respond(ok(config))
    expect(await screen.findByRole('button', { name: 'Export CSV' })).toBeTruthy()
    expect(screen.queryByText('Something went wrong')).toBeNull()
  })

  it('shows the new error when it fails again', async () => {
    const { respond } = setup()
    await clickRetry()
    await respond(answer(502, 'Bad gateway'))
    expect(screen.getByText('Bad gateway')).toBeTruthy()
    expect(retryButton().disabled).toBe(false)
  })

  it.each([
    [401, 'Sign in to continue'],
    [403, 'You don’t have admin access'],
  ])('lets a %s from the retry take over the whole panel', async (status, title) => {
    const { respond } = setup()
    await clickRetry()
    await userEvent.click(item(/Invites/))
    await respond(answer(status))
    expect(screen.getByText(title)).toBeTruthy()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('drops the entry when the add-on turns out not to be installed', async () => {
    const { respond } = setup()
    await clickRetry()
    await respond(answer(404))
    expect(within(nav()).queryByRole('button', { name: /Waitlist/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Invites body 0' })).toBeTruthy()
  })

  it('still starts over from the full-screen error when there are no host sections', async () => {
    const probe = vi
      .fn()
      .mockImplementationOnce(() => answer(500, 'Database is down'))
      .mockImplementation(() => new Promise(() => {}))
    render(<AdminPanel client={withWaitlist({ config: probe })} />)

    await clickRetry()

    expect(screen.getByRole('status', { name: 'Loading…' })).toBeTruthy()
  })

  it('ignores a retry that answers after the client changed', async () => {
    const { view, sections, respond } = setup()
    await clickRetry()
    view.rerender(<AdminPanel client={noAddons()} sections={sections} />)
    await screen.findByRole('button', { name: 'Invites body 0' })

    await respond(answer(401))

    expect(screen.queryByText('Sign in to continue')).toBeNull()
    expect(screen.getByRole('navigation')).toBeTruthy()
  })
})

describe('AdminPanel sign-out', () => {
  const signOutButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out' })

  it('is not there without onSignOut', async () => {
    render(<AdminPanel client={noAddons()} sections={[invites]} />)
    await screen.findByRole('navigation')
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('sits in the sidebar with the user and the back link, disabled while it runs', async () => {
    let finish = () => {}
    const onSignOut = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(
      <AdminPanel
        client={noAddons()}
        sections={[invites]}
        onSignOut={onSignOut}
        user={{ name: 'Ada', email: 'ada@example.com' }}
        backHref="/home"
      />,
    )
    await screen.findByRole('navigation')
    const sidebar = screen.getByRole('complementary')
    expect(within(sidebar).getByText('ada@example.com')).toBeTruthy()
    expect(within(sidebar).getByRole('link', { name: 'Back to app' })).toBeTruthy()

    await userEvent.click(within(sidebar).getByRole('button', { name: 'Sign out' }))
    await userEvent.click(signOutButton())

    expect(signOutButton().disabled).toBe(true)
    expect(onSignOut).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    expect(signOutButton().disabled).toBe(false)
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('offline'))],
    [
      'throws',
      () => {
        throw new Error('offline')
      },
    ],
  ])('enables the button again and says so when onSignOut %s', async (_, onSignOut) => {
    render(<AdminPanel client={noAddons()} sections={[invites]} onSignOut={onSignOut} />)
    await screen.findByRole('navigation')

    await userEvent.click(signOutButton())

    expect(await screen.findByText('Couldn’t sign out')).toBeTruthy()
    expect(signOutButton().disabled).toBe(false)
  })

  it('accepts a synchronous onSignOut', async () => {
    const onSignOut = vi.fn()
    render(<AdminPanel client={noAddons()} sections={[invites]} onSignOut={onSignOut} />)
    await screen.findByRole('navigation')
    await userEvent.click(signOutButton())
    expect(onSignOut).toHaveBeenCalledTimes(1)
    expect(signOutButton().disabled).toBe(false)
  })

  it.each([
    ['with a back link', '/home'],
    ['without one', undefined],
  ])('is offered on the 403 screen %s', async (_, backHref) => {
    const onSignOut = vi.fn()
    render(
      <AdminPanel
        client={withWaitlist({ config: vi.fn(() => failure(403)) })}
        onSignOut={onSignOut}
        backHref={backHref}
      />,
    )
    await screen.findByText('You don’t have admin access')
    expect(screen.queryByRole('link', { name: 'Back to app' }) !== null).toBe(Boolean(backHref))
    await userEvent.click(signOutButton())
    expect(onSignOut).toHaveBeenCalledTimes(1)
  })

  it('is not offered to someone who is not signed in', async () => {
    render(
      <AdminPanel
        client={withWaitlist({ config: vi.fn(() => failure(401)) })}
        onSignOut={() => {}}
      />,
    )
    await screen.findByText('Sign in to continue')
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
  })

  it('speaks Spanish', async () => {
    render(
      <AdminPanel
        client={noAddons()}
        sections={[invites]}
        locale="es"
        onSignOut={() => Promise.reject(new Error('offline'))}
      />,
    )
    await screen.findByRole('navigation')
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    expect(await screen.findByText('No se pudo cerrar la sesión')).toBeTruthy()
  })
})

describe('the toolbar offset', () => {
  const withToolbar: AdminSection = {
    id: 'bulk',
    title: 'Bulk',
    render: () => (
      <>
        <Toolbar label="default">x</Toolbar>
        <Toolbar label="explicit" offset={40}>
          x
        </Toolbar>
      </>
    ),
  }
  const shift = (name: string) => screen.getByRole('toolbar', { name }).getAttribute('style') ?? ''

  it.each([
    [false, '130px'],
    [true, '0px'],
  ])('comes from the panel (narrow: %s), and an explicit one wins', async (narrow, expected) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: narrow,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    render(<AdminPanel client={noAddons()} sections={[withToolbar]} />)
    await screen.findByRole('navigation')

    expect(shift('default')).toContain(`calc(50% + ${expected})`)
    expect(shift('explicit')).toContain('calc(50% + 40px)')
  })

  it('is none outside the panel', () => {
    render(<Toolbar label="alone">x</Toolbar>)
    expect(shift('alone')).toBe('')
  })
})

describe('waitlist referral ranking', () => {
  const ranked = {
    id: '1',
    email: 'ada@example.com',
    status: 'pending',
    position: 2,
    referralCount: 1,
    referralRank: 1,
    createdAt: new Date().toISOString(),
    decidedAt: null,
  }

  it('is a view of its own, reached by keyboard, when the server has referrals', async () => {
    const list = vi.fn(() => ok({ entries: [ranked], total: 1, limit: 25, offset: 0 }))
    const client = withWaitlist({ config: vi.fn(() => ok({ ...config, referrals: true })), list })
    render(<AdminPanel client={client} />)
    const queue = await screen.findByRole('tab', { name: 'Queue' })
    act(() => queue.focus())
    await userEvent.keyboard('{ArrowRight}{Enter}')

    const table = await screen.findByRole('table', { name: 'Referral rank' })
    await within(table).findByText('ada@example.com')
    expect(within(table).getByText('#1')).toBeTruthy()
    expect(within(table).getByText('#2')).toBeTruthy()
    expect(list).toHaveBeenCalledWith({ sortBy: 'rank', limit: 25, offset: 0 })
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull()
  })

  it('shows the failure and offers a retry', async () => {
    const list = vi.fn((query: { sortBy?: string }) =>
      query.sortBy === 'rank'
        ? failure(500, 'Database is down')
        : ok({ entries: [], total: 0, limit: 25, offset: 0 }),
    )
    const client = withWaitlist({ config: vi.fn(() => ok({ ...config, referrals: true })), list })
    render(<AdminPanel client={client} />)
    await userEvent.click(await screen.findByRole('tab', { name: 'Referral rank' }))
    expect(await screen.findByText('Database is down')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('has no view switch without referrals', async () => {
    render(<AdminPanel client={withWaitlist()} />)
    await screen.findByRole('button', { name: /Export CSV/ })
    expect(screen.queryByRole('tab')).toBeNull()
  })
})
