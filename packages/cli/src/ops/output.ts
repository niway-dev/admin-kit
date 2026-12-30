// What the operator commands print: JSON for agents, short text for people.

import type { ApiError } from '@admin-kit/core/client'

/** A command line that cannot run: exit code 2, before any request. */
export class UsageError extends Error {}

/** The API, or the way to it, failed: exit code 1. */
export class ApiFailure extends Error {
  constructor(readonly error: ApiError) {
    super(error.message)
  }
}

/**
 * Text from the server, such as a hook error, printed on a terminal: control
 * characters (escape sequences, line breaks) are replaced.
 */
export function clean(value: unknown): string {
  return value === null || value === undefined || value === ''
    ? '-'
    : String(value).replace(/\p{Cc}+/gu, ' ')
}

/** Columns padded to their widest cell. */
export function table(header: readonly string[], rows: readonly unknown[][]): string[] {
  const cells = [header.slice(), ...rows.map((row) => row.map(clean))]
  const widths = header.map((_, column) => Math.max(...cells.map((row) => row[column]!.length)))
  return cells.map((row) =>
    row
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join('  ')
      .trimEnd(),
  )
}

const HINTS: Partial<Record<number, string>> = {
  401: 'Check ADMIN_KIT_TOKEN. A read-only token cannot change anything.',
  404: 'If the route does not exist, check --url and --base-path.',
}

/** One error on stderr: a JSON document with `--json`, a line (and a hint) without. */
export function formatError(error: ApiError, json: boolean): string {
  if (json) {
    const { code, message, status, policy } = error
    return JSON.stringify({ error: { code, message, status, ...(policy ? { policy } : {}) } })
  }
  const status = error.status ? `, HTTP ${error.status}` : ''
  const hint = HINTS[error.status]
  return `admin-kit: ${clean(error.message)} (${clean(error.code)}${status})${hint ? `\n${hint}` : ''}`
}
