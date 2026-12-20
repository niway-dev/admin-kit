import type { ApiError } from '@admin-kit/core/client'
import type { IconSource } from '@admin-kit/ui'

/** The Badge tone and tile dot of each status. Anything unknown is neutral. */
export const STATUS_TONE: Record<string, 'neutral' | 'accent' | 'positive' | 'warning' | 'danger'> =
  {
    pending: 'warning',
    approved: 'accent',
    rejected: 'danger',
    completed: 'positive',
    revoked: 'neutral',
  }

/**
 * Backend actions carry only an id and a label. Pick a fitting icon from the
 * id, falling back to a bolt, so a row action can be an icon button.
 */
export function actionIcon(id: string): IconSource {
  if (/invite|send/.test(id)) return 'send'
  if (/mail/.test(id)) return 'mail'
  if (/log|contact|note/.test(id)) return 'notebook-pen'
  if (/export|download/.test(id)) return 'download'
  if (/copy/.test(id)) return 'copy'
  return 'zap'
}

/** The sort icon state of a column header. */
export function sortState(
  sort: { by: string; direction: 'asc' | 'desc' },
  column: string,
): 'asc' | 'desc' | 'none' {
  return sort.by === column ? sort.direction : 'none'
}

/** Quote one CSV cell. A leading `=`, `+`, `-` or `@` would run as a formula in a spreadsheet. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (value instanceof Date) text = value.toISOString()
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

/** Saves text as a file through a temporary link. */
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function unique(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].toSorted()
}

/** `en` becomes "English" in the panel's language; an unknown code stays as it is. */
export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/** The server's default `maxBatchSize`, used when `/config` does not send one. */
const DEFAULT_BATCH_SIZE = 100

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
  const step = Number.isInteger(size) && size > 0 ? size : DEFAULT_BATCH_SIZE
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
