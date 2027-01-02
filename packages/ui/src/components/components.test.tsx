// @vitest-environment jsdom
import type { FeedbackApi, PublicFeedbackList } from '@admin-kit/feedback/client'
import type { WaitlistApi } from '@admin-kit/waitlist/client'
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EarlyAccessApi } from '../client'
import { AdminKitProvider } from '../context'
import { createUseEarlyAccess, useEarlyAccess } from '../use-early-access'
import { EarlyAccessButton } from './early-access-button'
import { FeedbackWidget } from './feedback-widget'
import { WaitlistForm } from './waitlist-form'
import { WaitlistReferral } from './waitlist-referral'

afterEach(cleanup)

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })

function waitlistApi(overrides: Partial<Record<keyof WaitlistApi, unknown>> = {}) {
  return {
    fields: vi.fn(() =>
      ok({
        fields: [
          { name: 'company', label: 'Company', type: 'string', required: true },
          { name: 'seats', label: 'Seats', type: 'number', required: false },
          { name: 'newsletter', label: 'Newsletter', type: 'boolean', required: false },
        ],
      }),
    ),
    join: vi.fn(() => ok({ ok: true })),
    ...overrides,
  } as unknown as WaitlistApi & { join: ReturnType<typeof vi.fn> }
}

describe('WaitlistForm', () => {
  it('renders an input for every field the backend declares', async () => {
    render(<WaitlistForm client={{ waitlist: waitlistApi() }} />)
    expect(await screen.findByLabelText('Email')).toBeTruthy()
    expect(screen.getByLabelText('Company')).toBeTruthy()
    expect(screen.getByLabelText(/Seats/)).toBeTruthy()
    expect(screen.getByRole('checkbox')).toBeTruthy()
  })

  it('blocks an invalid email and a missing required field without calling the server', async () => {
    const waitlist = waitlistApi()
    render(<WaitlistForm client={{ waitlist }} />)
    await userEvent.type(await screen.findByLabelText('Email'), 'not-an-email')
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))

    expect(await screen.findByText('Enter a valid email address.')).toBeTruthy()
    expect(screen.getByText('This field is required.')).toBeTruthy()
    expect(waitlist.join).not.toHaveBeenCalled()
  })

  it('sends typed values, the source, the language and an empty honeypot, then confirms', async () => {
    const waitlist = waitlistApi()
    const onJoined = vi.fn()
    render(
      <AdminKitProvider client={{ waitlist }} locale="es">
        <WaitlistForm source="landing" onJoined={onJoined} />
      </AdminKitProvider>,
    )
    await userEvent.type(await screen.findByLabelText('Correo'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'Analytical Engines')
    await userEvent.type(screen.getByLabelText(/Seats/), '12')
    await userEvent.click(screen.getByRole('button', { name: 'Unirme a la lista de espera' }))

    await waitFor(() =>
      expect(waitlist.join).toHaveBeenCalledWith({
        email: 'ada@example.com',
        locale: 'es',
        source: 'landing',
        website: '',
        company: 'Analytical Engines',
        seats: 12,
        newsletter: false,
      }),
    )
    expect(
      await screen.findByText('¡Gracias! Este correo está en la lista de espera.'),
    ).toBeTruthy()
    expect(onJoined).toHaveBeenCalledTimes(1)
  })

  it('shows the same message to a returning visitor, so the form leaks nothing', async () => {
    const waitlist = waitlistApi()
    render(<WaitlistForm client={{ waitlist }} />)
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    expect(await screen.findByText('Thanks! This email is on the waitlist.')).toBeTruthy()
    expect(screen.queryByText(/already/)).toBeNull()
  })

  it('shows a retryable message when the server rejects the request', async () => {
    const waitlist = waitlistApi({
      join: vi.fn(() =>
        Promise.resolve({ data: null, error: { status: 500, code: 'X', message: 'boom' } }),
      ),
    })
    render(<WaitlistForm client={{ waitlist }} />)
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    expect(await screen.findByText('We could not add you. Try again in a moment.')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Join the waitlist' }) as HTMLButtonElement).disabled,
    ).toBe(false)
  })

  it('names the bot trap from its prop, since the backend no longer publishes it', async () => {
    const waitlist = waitlistApi()
    const { container } = render(<WaitlistForm client={{ waitlist }} honeypotField="homepage" />)
    await screen.findByLabelText('Email')
    expect(container.querySelector('input[name="homepage"]')).not.toBeNull()
    expect(container.querySelector('input[name="website"]')).toBeNull()
  })

  it('renders nothing when the backend has no waitlist', () => {
    const { container } = render(<WaitlistForm client={{}} />)
    expect(container.textContent).toBe('')
  })

  it('sends the widget token in the header and asks for a fresh one after each submit', async () => {
    const waitlist = waitlistApi()
    const attempts: number[] = []
    render(
      <WaitlistForm
        client={{ waitlist }}
        renderCaptcha={({ onToken, attempt }) => {
          attempts.push(attempt)
          return (
            <button type="button" onClick={() => onToken(`token-${attempt}`)}>
              Solve
            </button>
          )
        }}
      />,
    )
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    expect(await screen.findByText('Complete the verification first.')).toBeTruthy()
    expect(waitlist.join).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Solve' }))
    expect(screen.queryByText('Complete the verification first.')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    await waitFor(() => expect(waitlist.join).toHaveBeenCalledTimes(1))
    expect(waitlist.join.mock.calls[0]![1]).toEqual({ captchaToken: 'token-0' })
    await waitFor(() => expect(attempts.at(-1)).toBe(1))

    // The spent token is gone: a second submit asks for a new one first.
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    expect(await screen.findByText('Complete the verification first.')).toBeTruthy()
    expect(waitlist.join).toHaveBeenCalledTimes(1)
    await userEvent.click(screen.getByRole('button', { name: 'Solve' }))
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    await waitFor(() => expect(waitlist.join).toHaveBeenCalledTimes(2))
    expect(waitlist.join.mock.calls[1]![1]).toEqual({ captchaToken: 'token-1' })
  })

  it('sends a token the page passes in, before a widget token', async () => {
    const waitlist = waitlistApi()
    render(
      <WaitlistForm
        client={{ waitlist }}
        captchaToken="from-page"
        renderCaptcha={({ onToken }) => (
          <button type="button" onClick={() => onToken('from-widget')}>
            Solve
          </button>
        )}
      />,
    )
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Solve' }))
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    await waitFor(() =>
      expect(waitlist.join.mock.calls[0]![1]).toEqual({ captchaToken: 'from-page' }),
    )
  })

  it('treats an empty page token as none and uses the widget token', async () => {
    const waitlist = waitlistApi()
    render(
      <WaitlistForm
        client={{ waitlist }}
        captchaToken=""
        renderCaptcha={({ onToken }) => (
          <button type="button" onClick={() => onToken('from-widget')}>
            Solve
          </button>
        )}
      />,
    )
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Solve' }))
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    await waitFor(() =>
      expect(waitlist.join.mock.calls[0]![1]).toEqual({ captchaToken: 'from-widget' }),
    )
  })
})

// The button only calls `status` and `request`, so the double implements just those.
describe('referrals', () => {
  it('sends the referral code the visitor arrived with', async () => {
    const waitlist = waitlistApi({ fields: vi.fn(() => ok({ fields: [] })) })
    render(<WaitlistForm client={{ waitlist }} referral="AAAAAAAAAAAAAAAA" />)
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com{Enter}')
    await waitFor(() =>
      expect(waitlist.join).toHaveBeenCalledWith(
        expect.objectContaining({ referral: 'AAAAAAAAAAAAAAAA' }),
      ),
    )
  })

  const share = (status: unknown) => (
    <WaitlistReferral
      client={{ waitlist: waitlistApi({ status }) }}
      token="status-token"
      shareUrl={(code) => `https://example.com/join?ref=${code}`}
    />
  )
  const entry = { email: 'ada@example.com', status: 'pending', position: 2 }

  it('shows the share link, the credits and the rank from the status proof', async () => {
    const status = vi.fn(() =>
      ok({ ...entry, referral: { code: 'abc', verifiedReferrals: 3, rank: 1 } }),
    )
    render(share(status))
    expect(((await screen.findByLabelText('Share your link')) as HTMLInputElement).value).toBe(
      'https://example.com/join?ref=abc',
    )
    expect(screen.getByText('Verified referrals').nextSibling?.textContent).toBe('3')
    expect(screen.getByText('Referral rank').nextSibling?.textContent).toBe('#1')
    expect(screen.getByText('Verified referrals count toward your rank.')).toBeTruthy()
    expect(status).toHaveBeenCalledWith({ token: 'status-token' })
  })

  it('says why it failed and retries from the keyboard', async () => {
    const status = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { status: 400, message: 'expired' } })
      .mockResolvedValue({
        data: { ...entry, referral: { code: 'abc', verifiedReferrals: 0, rank: null } },
        error: null,
      })
    render(share(status))
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not load/)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText('Not in the queue')).toBeTruthy()
  })

  it('renders nothing when the server has no referrals', async () => {
    const status = vi.fn(() => ok(entry))
    const { container } = render(share(status))
    // The loading skeleton has no text either, so wait for it to go away.
    await waitFor(() => {
      expect(status).toHaveBeenCalled()
      expect(container.querySelector('[aria-busy]')).toBeNull()
    })
    expect(container.innerHTML).toBe('')
  })
})

function earlyAccessApi(status: 'none' | 'pending' | 'approved' | 'rejected' | 'revoked') {
  return {
    status: vi.fn(() => ok({ status })),
    request: vi.fn(() => ok({ status: 'pending' as const, alreadyRequested: false })),
  } as unknown as EarlyAccessApi & {
    status: ReturnType<typeof vi.fn>
    request: ReturnType<typeof vi.fn>
  }
}

describe('EarlyAccessButton', () => {
  it('requests the named feature and then shows the request as sent', async () => {
    const earlyAccess = earlyAccessApi('none')
    render(<EarlyAccessButton feature="new-editor" client={{ earlyAccess }} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Request early access' }))

    expect(earlyAccess.request).toHaveBeenCalledWith('new-editor')
    const sent = await screen.findByRole('button', { name: 'Request sent' })
    expect((sent as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows an approved user that they already have access', async () => {
    render(
      <EarlyAccessButton
        feature="new-editor"
        client={{ earlyAccess: earlyAccessApi('approved') }}
      />,
    )
    expect(await screen.findByRole('button', { name: 'You have early access' })).toBeTruthy()
  })

  it('tells a person whose access was revoked that it ended', async () => {
    render(
      <EarlyAccessButton
        feature="new-editor"
        client={{ earlyAccess: earlyAccessApi('revoked') }}
      />,
    )
    const ended = await screen.findByRole('button', { name: 'Your early access ended' })
    expect((ended as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders nothing without an early-access client', () => {
    const { container } = render(<EarlyAccessButton feature="new-editor" client={{}} />)
    expect(container.textContent).toBe('')
  })
})

describe('useEarlyAccess', () => {
  it('reports loading, then access once the request is approved', async () => {
    const earlyAccess = earlyAccessApi('approved')
    const { result } = renderHook(() => useEarlyAccess('new-editor', { client: { earlyAccess } }))

    expect(result.current).toMatchObject({ status: 'loading', loading: true, hasAccess: false })
    await waitFor(() => expect(result.current.hasAccess).toBe(true))
    expect(earlyAccess.status).toHaveBeenCalledWith('new-editor')
    expect(result.current).toMatchObject({ status: 'approved', loading: false })
  })

  it('denies access for every state other than approved', async () => {
    for (const status of ['none', 'pending', 'rejected', 'revoked'] as const) {
      const { result, unmount } = renderHook(() =>
        useEarlyAccess('new-editor', { client: { earlyAccess: earlyAccessApi(status) } }),
      )
      await waitFor(() => expect(result.current.status).toBe(status))
      expect(result.current.hasAccess, status).toBe(false)
      unmount()
    }
  })

  it('denies access without a client, and when the status call fails', async () => {
    const none = renderHook(() => useEarlyAccess('new-editor', { client: {} }))
    expect(none.result.current).toMatchObject({ status: 'unavailable', hasAccess: false })

    const failing = {
      status: vi.fn(() =>
        Promise.resolve({ data: null, error: { status: 401, code: 'UNAUTHORIZED', message: 'x' } }),
      ),
    } as unknown as EarlyAccessApi
    const signedOut = renderHook(() =>
      useEarlyAccess('new-editor', { client: { earlyAccess: failing } }),
    )
    await waitFor(() => expect(signedOut.result.current.status).toBe('unavailable'))
    expect(signedOut.result.current.hasAccess).toBe(false)
  })

  it('requests access and shows the answer', async () => {
    const earlyAccess = earlyAccessApi('none')
    const { result } = renderHook(() => useEarlyAccess('new-editor', { client: { earlyAccess } }))
    await waitFor(() => expect(result.current.status).toBe('none'))

    await act(() => result.current.request())

    expect(earlyAccess.request).toHaveBeenCalledWith('new-editor')
    expect(result.current.status).toBe('pending')
  })

  it('reads the client from the provider and types the feature names it was built with', async () => {
    const earlyAccess = earlyAccessApi('approved')
    const useTyped = createUseEarlyAccess<{ features: readonly ['new-editor', 'dark-mode'] }>()
    const { result } = renderHook(() => useTyped('dark-mode'), {
      wrapper: ({ children }) => (
        <AdminKitProvider client={{ earlyAccess }}>{children}</AdminKitProvider>
      ),
    })

    await waitFor(() => expect(result.current.hasAccess).toBe(true))
    // Type-only check, never called: an unknown feature name does not compile.
    const rejectsUnknownFeature = () =>
      // @ts-expect-error 'light-mode' is not one of the configured features
      useTyped('light-mode')
    expect(rejectsUnknownFeature).toBeTypeOf('function')
  })
})

const ideas = (offset: number, title: string): PublicFeedbackList => ({
  items: [
    {
      id: title,
      title,
      body: 'Details',
      category: null,
      status: 'open',
      votes: 0,
      voted: false,
    } as PublicFeedbackList['items'][number],
  ],
  total: 25,
  limit: 20,
  offset,
  categories: [],
  signedIn: true,
})

describe('FeedbackWidget', () => {
  const failed = (status: number) => Promise.resolve({ data: null, error: { status } })

  it('says a later page failed, keeps the pager on the shown page and retries', async () => {
    const list = vi
      .fn()
      .mockImplementationOnce(() => ok(ideas(0, 'First')))
      .mockImplementationOnce(() => failed(500))
      .mockImplementation(() => ok(ideas(20, 'Second')))
    const feedback = { public: list } as unknown as FeedbackApi
    render(<FeedbackWidget client={{ feedback }} />)

    await userEvent.click(await screen.findByRole('button', { name: 'Next' }))
    expect((await screen.findByRole('alert')).textContent).toContain('We could not load the ideas.')
    expect(screen.getByText('First')).toBeTruthy()
    expect(screen.getByText('Page 1 of 2')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Second')).toBeTruthy()
    expect(screen.getByText('Page 2 of 2')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(list).toHaveBeenLastCalledWith({ limit: 20, offset: 20 })
  })

  it('says the refresh after a refused vote failed', async () => {
    const list = vi
      .fn()
      .mockImplementationOnce(() => ok(ideas(0, 'First')))
      .mockImplementation(() => failed(500))
    const feedback = { public: list, vote: () => failed(409) } as unknown as FeedbackApi
    render(<FeedbackWidget client={{ feedback }} />)

    await userEvent.click(await screen.findByRole('button', { name: /First/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('We could not load the ideas.')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('asks to sign in when a vote is refused for an ended session', async () => {
    const feedback = {
      public: () => ok(ideas(0, 'First')),
      vote: () => failed(401),
    } as unknown as FeedbackApi
    render(<FeedbackWidget client={{ feedback }} />)

    await userEvent.click(await screen.findByRole('button', { name: /First/ }))
    expect(await screen.findByText('Sign in to share an idea or vote.')).toBeTruthy()
  })
})
