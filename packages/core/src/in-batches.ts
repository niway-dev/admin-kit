// Splitting a bulk call into requests the server accepts. Browser-safe: the
// admin panel and the CLI both use it.

import type { ApiError } from './client'
import { DEFAULT_MAX_BATCH_SIZE } from './batch'

/** What a batched call gave back: the merged data of every batch that ran, and the error that stopped it. */
export type BatchedResult<T> = { data: T | null; error: ApiError | null }

/**
 * Sends `ids` in consecutive requests of at most `size` (the server's
 * `maxBatchSize`) and merges what they return. It stops at the first request
 * that fails (network, auth, validation); the batches before it were already
 * applied, so their merged data comes back next to the error.
 */
export async function inBatches<T>(
  ids: readonly string[],
  size: number,
  call: (ids: string[]) => Promise<{ data: T; error: null } | { data: null; error: ApiError }>,
  merge: (into: T, next: T) => T,
): Promise<BatchedResult<T>> {
  // `/config` is read at runtime; a backend older than the panel has no
  // `maxBatchSize`, so fall back to the server's default rather than send `[]`.
  const step = Number.isInteger(size) && size > 0 ? size : DEFAULT_MAX_BATCH_SIZE
  let data: T | null = null
  for (let i = 0; i < ids.length; i += step) {
    const result = await call(ids.slice(i, i + step))
    if (result.error) return { data, error: result.error }
    data = data === null ? result.data : merge(data, result.data)
  }
  return { data, error: null }
}

type DecisionLike = {
  updated: unknown[]
  skipped: unknown[]
  notFound: string[]
  hookFailures?: unknown[]
}

/** Merges two bulk decision results. */
export function mergeDecisions<T extends DecisionLike>(into: T, next: T): T {
  return {
    ...into,
    updated: [...into.updated, ...next.updated],
    skipped: [...into.skipped, ...next.skipped],
    notFound: [...into.notFound, ...next.notFound],
    hookFailures: [...(into.hookFailures ?? []), ...(next.hookFailures ?? [])],
  }
}

/** Merges two per-entry result lists (run-action, retry-hook). */
export function mergeResults<T extends { results: unknown[] }>(into: T, next: T): T {
  return { ...into, results: [...into.results, ...next.results] }
}
