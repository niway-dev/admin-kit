// @vitest-environment jsdom
import type { WaitlistApi } from '@admin-kit/waitlist/client'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EarlyAccessApi } from '../client'
import { AdminKitProvider } from '../context'
import { EarlyAccessButton } from './early-access-button'
import { WaitlistForm } from './waitlist-form'

afterEach(cleanup)

const ok = <T,>(data: T) => Promise.resolve({ data, error: null })

function waitlistApi(overrides: Partial<Record<keyof WaitlistApi, unknown>> = {}) {
  return {
    fields: vi.fn(() =>
      ok({
        honeypotField: 'website',
        fields: [
          { name: 'company', label: 'Company', type: 'string', required: true },
          { name: 'seats', label: 'Seats', type: 'number', required: false },
          { name: 'newsletter', label: 'Newsletter', type: 'boolean', required: false },
        ],
      }),
    ),
    join: vi.fn(() => ok({ status: 'pending', position: 7, alreadyJoined: false })),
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

  it('sends typed values, the source, the language and an empty honeypot, then shows the place', async () => {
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
    expect(await screen.findByText('Estás en la lista. Tu lugar: #7.')).toBeTruthy()
    expect(onJoined).toHaveBeenCalledWith({ position: 7, alreadyJoined: false })
  })

  it('tells a returning visitor they are already on the list', async () => {
    const waitlist = waitlistApi({
      join: vi.fn(() => ok({ status: 'pending', position: 3, alreadyJoined: true })),
    })
    render(<WaitlistForm client={{ waitlist }} />)
    await userEvent.type(await screen.findByLabelText('Email'), 'ada@example.com')
    await userEvent.type(screen.getByLabelText('Company'), 'X')
    await userEvent.click(screen.getByRole('button', { name: 'Join the waitlist' }))
    expect(
      await screen.findByText('This email is already on the list. Your place: #3.'),
    ).toBeTruthy()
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

  it('renders nothing when the backend has no waitlist', () => {
    const { container } = render(<WaitlistForm client={{}} />)
    expect(container.textContent).toBe('')
  })
})

function earlyAccessApi(status: 'none' | 'pending' | 'approved' | 'rejected') {
  return {
    status: vi.fn(() => ok({ status })),
    request: vi.fn(() => ok({ status: 'pending' as const })),
  } satisfies EarlyAccessApi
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

  it('renders nothing without an early-access client', () => {
    const { container } = render(<EarlyAccessButton feature="new-editor" client={{}} />)
    expect(container.textContent).toBe('')
  })
})
