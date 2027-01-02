// @vitest-environment jsdom
import type { ActiveBanners, BannersApi } from '@admin-kit/banners/client'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BannerSlot } from './banner-slot'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.localStorage.clear()
})

const item = (id: string, title: string, extra = {}) => ({
  id,
  revision: 1,
  title,
  body: 'Body',
  cta: null,
  tone: 'info' as const,
  endsAt: null,
  ...extra,
})

const answer = (banners: ActiveBanners['banners'], extra: Partial<ActiveBanners> = {}) => ({
  data: {
    banners,
    now: new Date().toISOString(),
    nextChangeAt: null,
    signedIn: false,
    ...extra,
  },
  error: null,
})

const failure = (status: number) => ({
  data: null,
  error: { status, code: 'FAILED', message: 'nope' },
})

function api(active: (path: string) => Promise<unknown>, dismiss?: () => Promise<unknown>) {
  return {
    active: vi.fn(active),
    dismiss: vi.fn(dismiss ?? (async () => ({ data: { dismissed: true }, error: null }))),
  } as unknown as BannersApi & {
    active: ReturnType<typeof vi.fn>
    dismiss: ReturnType<typeof vi.fn>
  }
}

const dismissButton = () => screen.findByRole('button', { name: 'Dismiss announcement' })

describe('BannerSlot', () => {
  it('shows the first match and, for a visitor, remembers a dismissal in this browser', async () => {
    const banners = api(async () => answer([item('a', 'First'), item('b', 'Second')]))
    const view = render(<BannerSlot client={{ banners }} path="/" />)
    expect(await screen.findByText('First')).toBeTruthy()
    expect(screen.queryByText('Second')).toBeNull()

    // Keyboard: tab to the close button and press it, then Escape on the next one.
    await userEvent.tab()
    expect(document.activeElement).toBe(await dismissButton())
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText('Second')).toBeTruthy()
    ;(await dismissButton()).focus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Second')).toBeNull())
    expect(banners.dismiss).not.toHaveBeenCalled()

    view.unmount()
    render(<BannerSlot client={{ banners }} path="/" />)
    await waitFor(() => expect(banners.active).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('First')).toBeNull()
  })

  it('saves a signed-in dismissal on the server, and keeps the banner when that fails', async () => {
    let listed = [item('a', 'First')]
    let reject = true
    const banners = api(
      async () => answer(listed, { signedIn: true }),
      async () => {
        if (reject) throw new TypeError('offline')
        listed = []
        return { data: { dismissed: true }, error: null }
      },
    )
    // A visitor on this browser closed it before: that does not count for an account.
    window.localStorage.setItem('admin-kit:banners:dismissed', '["a:1"]')
    render(<BannerSlot client={{ banners }} path="/" />)

    await userEvent.click(await dismissButton())
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'This announcement could not be dismissed. Try again.',
    )
    reject = false
    await userEvent.click(await dismissButton())
    await waitFor(() => expect(screen.queryByText('First')).toBeNull())
    expect(banners.dismiss).toHaveBeenLastCalledWith('a', 1)
  })

  it('shows nothing when a load fails, and asks again when the tab comes back', async () => {
    let call = 0
    const banners = api(async () => {
      call += 1
      if (call === 1) throw new TypeError('offline')
      if (call === 2) return failure(500)
      return answer([item('a', 'Back again')])
    })
    const view = render(<BannerSlot client={{ banners }} path="/" />)
    for (const calls of [1, 2]) {
      await waitFor(() => expect(banners.active).toHaveBeenCalledTimes(calls))
      expect(view.container.textContent).toBe('')
      expect(screen.queryByRole('alert')).toBeNull()
      act(() => void document.dispatchEvent(new Event('visibilitychange')))
    }
    expect(await screen.findByText('Back again')).toBeTruthy()
  })

  it('renders nothing when the backend has no banners', async () => {
    const banners = api(async () => failure(404))
    const view = render(<BannerSlot client={{ banners }} path="/" />)
    await waitFor(() => expect(banners.active).toHaveBeenCalled())
    expect(view.container.textContent).toBe('')
    view.rerender(<BannerSlot client={{}} path="/" />)
    expect(view.container.textContent).toBe('')
  })

  it('never shows an answer for another page or another person', async () => {
    const waiting = new Map<string, (value: unknown) => void>()
    const banners = api((path) => new Promise((resolve) => waiting.set(path, resolve)))
    const view = render(<BannerSlot client={{ banners }} path="/old" refreshKey="ada" />)
    const old = waiting.get('/old')!
    view.rerender(<BannerSlot client={{ banners }} path="/new" refreshKey="ada" />)
    await act(async () => waiting.get('/new')!(answer([item('n', 'For the new page')])))
    await act(async () => old(answer([item('o', 'For the old page')])))
    expect(screen.getByText('For the new page')).toBeTruthy()
    expect(screen.queryByText('For the old page')).toBeNull()

    // Signing out: the previous person's banner goes before the next answer.
    view.rerender(<BannerSlot client={{ banners }} path="/new" refreshKey="" />)
    expect(screen.queryByText('For the new page')).toBeNull()
  })

  it('asks again at the next boundary and drops what has ended', async () => {
    vi.useFakeTimers()
    const end = new Date(Date.now() + 60_000).toISOString()
    let listed = [item('a', 'Closing soon', { endsAt: end })]
    let offline = false
    const banners = api(async () => {
      if (offline) throw new TypeError('offline')
      return answer(listed, { nextChangeAt: listed.length ? end : null })
    })
    render(<BannerSlot client={{ banners }} path="/" />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(screen.getByText('Closing soon')).toBeTruthy()

    offline = true
    listed = []
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(screen.queryByText('Closing soon')).toBeNull()
    expect(banners.active).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('arms the timer again when an answer repeats the same boundary', async () => {
    vi.useFakeTimers()
    const maxDelay = 2 ** 31 - 1
    const startsAt = new Date(Date.now() + maxDelay + 60_000).toISOString()
    const banners = api(async () =>
      Date.now() < Date.parse(startsAt)
        ? answer([], { nextChangeAt: startsAt })
        : answer([item('a', 'At last')]),
    )
    render(<BannerSlot client={{ banners }} path="/" />)
    await act(() => vi.advanceTimersByTimeAsync(0))
    // Longer than a timer can wait: it wakes early and gets the same answer.
    await act(() => vi.advanceTimersByTimeAsync(maxDelay))
    expect(banners.active).toHaveBeenCalledTimes(2)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(screen.getByText('At last')).toBeTruthy()
    expect(banners.active).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['page', { path: '/new', refreshKey: 'ada' }],
    ['person', { path: '/old', refreshKey: 'bob' }],
  ])('ignores a dismissal that answers after the %s changed', async (_, next) => {
    for (const outcome of ['saved', 'failed'] as const) {
      const pending: { resolve: (value: unknown) => void; reject: (error: Error) => void }[] = []
      const banners = api(
        async () => answer([item('a', 'Same everywhere')], { signedIn: true }),
        () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
      )
      const view = render(<BannerSlot client={{ banners }} path="/old" refreshKey="ada" />)
      await userEvent.click(await dismissButton())
      view.rerender(<BannerSlot client={{ banners }} {...next} />)
      await waitFor(() => expect(banners.active).toHaveBeenCalledTimes(2))
      // The new visit can dismiss it while the old request is still out.
      await userEvent.click(await dismissButton())
      expect(banners.dismiss).toHaveBeenCalledTimes(2)

      await act(async () =>
        outcome === 'saved'
          ? pending[0]!.resolve({ data: { dismissed: true }, error: null })
          : pending[0]!.reject(new TypeError('offline')),
      )
      expect(screen.getByText('Same everywhere')).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
      expect(await dismissButton()).toHaveProperty('disabled', true)
      expect(banners.active).toHaveBeenCalledTimes(2)
      view.unmount()
    }
  })

  it('drops a banner the server no longer has when it is dismissed', async () => {
    let listed = [item('a', 'Withdrawn meanwhile')]
    const banners = api(
      async () => answer(listed, { signedIn: true }),
      async () => {
        listed = []
        return failure(404)
      },
    )
    render(<BannerSlot client={{ banners }} path="/" />)
    await userEvent.click(await dismissButton())
    await waitFor(() => expect(screen.queryByText('Withdrawn meanwhile')).toBeNull())
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
