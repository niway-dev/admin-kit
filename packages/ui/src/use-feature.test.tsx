// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdminKitClient, FeaturesApi } from './client'
import { createUseFeature, refreshFeatures, useFeature } from './use-feature'

afterEach(cleanup)

type Answer = { data: { flags: Record<string, boolean>; version: number }; error: null }
const ok = (flags: Record<string, boolean>): Answer => ({
  data: { flags, version: 1 },
  error: null,
})

function clientWith(me: () => Promise<unknown>) {
  const features = { me: vi.fn(me) } as unknown as FeaturesApi & { me: ReturnType<typeof vi.fn> }
  return { client: { features } as AdminKitClient, me: features.me }
}

describe('useFeature', () => {
  it('is false until the map arrives, then the backend value for the key', async () => {
    const { client } = clientWith(async () => ok({ 'new-editor': true }))
    const { result } = renderHook(() => useFeature('new-editor', { client }))

    expect(result.current).toBe(false)
    await waitFor(() => expect(result.current).toBe(true))
  })

  it('fetches once for any number of hooks and keys on the same client', async () => {
    const { client, me } = clientWith(async () => ok({ a: true, b: false }))
    const first = renderHook(() => useFeature('a', { client }))
    const second = renderHook(() => useFeature('b', { client }))

    await waitFor(() => expect(first.result.current).toBe(true))
    expect(second.result.current).toBe(false)
    expect(me).toHaveBeenCalledTimes(1)
  })

  it('treats a key the server did not send as off, never on', async () => {
    const { client } = clientWith(async () => ok({ other: true }))
    const { result } = renderHook(() => useFeature('missing', { client }))
    await waitFor(() => expect(client.features!.me).toHaveBeenCalled())
    expect(result.current).toBe(false)
  })

  it('stays false when there is no client, no add-on, or the request fails', async () => {
    expect(renderHook(() => useFeature('a', { client: {} })).result.current).toBe(false)

    const failing = clientWith(async () => ({
      data: null,
      error: { status: 500, code: 'X', message: 'down' },
    }))
    const { result } = renderHook(() => useFeature('a', { client: failing.client }))
    await waitFor(() => expect(failing.me).toHaveBeenCalled())
    expect(result.current).toBe(false)
  })

  it('keeps the last good map when a refresh fails', async () => {
    const answers: unknown[] = [
      ok({ a: true }),
      { data: null, error: { status: 500, code: 'X', message: 'down' } },
    ]
    const { client, me } = clientWith(async () => answers.shift())
    const { result } = renderHook(() => useFeature('a', { client }))
    await waitFor(() => expect(result.current).toBe(true))

    await act(() => refreshFeatures(client))
    expect(me).toHaveBeenCalledTimes(2)
    expect(result.current).toBe(true)
  })

  it('fetches again when refreshKey changes, for example on sign-in', async () => {
    const answers = [ok({ a: false }), ok({ a: true })]
    const { client, me } = clientWith(async () => answers.shift())
    const { result, rerender } = renderHook(
      ({ user }: { user: string | null }) => useFeature('a', { client, refreshKey: user }),
      { initialProps: { user: null as string | null } },
    )
    await waitFor(() => expect(me).toHaveBeenCalledTimes(1))
    expect(result.current).toBe(false)

    rerender({ user: 'u1' })
    await waitFor(() => expect(result.current).toBe(true))
    expect(me).toHaveBeenCalledTimes(2)
  })

  it('is typed from the server plugin registry', () => {
    const useTyped = createUseFeature<{ registry: { 'new-editor': { default: false } } }>()
    const { result } = renderHook(() => {
      // @ts-expect-error 'editor' is not in the registry
      useTyped('editor', { client: {} })
      return useTyped('new-editor', { client: {} })
    })
    expect(result.current).toBe(false)
  })
})
