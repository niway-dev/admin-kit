import type { EmailMessage, EmailPort } from '../../ports'
import { assertBody, recipients } from './shared'

/** @experimental */
export type MemoryEmail = EmailPort & {
  /** Every message sent, in order. A repeated `idempotencyKey` is stored once. */
  readonly sent: EmailMessage[]
  clear(): void
}

/**
 * Keeps messages in memory, for tests and local development. Like Resend, a
 * second message with an `idempotencyKey` it already saw is not stored again
 * and returns the first id, and the same key with a different message throws,
 * so a test catches a retried hook that builds a different body.
 *
 * @experimental
 */
export function memoryEmail(): MemoryEmail {
  const sent: EmailMessage[] = []
  const byKey = new Map<string, { id: string; payload: string }>()
  let next = 1
  return {
    id: 'memory',
    sent,
    clear() {
      sent.length = 0
      byKey.clear()
    },
    async send(message) {
      assertBody(message)
      recipients(message)
      if (message.idempotencyKey) {
        const existing = byKey.get(message.idempotencyKey)
        if (existing) {
          if (existing.payload !== payloadOf(message)) {
            throw new Error(
              `admin-kit: memoryEmail saw idempotency key ${message.idempotencyKey} with a different message`,
            )
          }
          return { id: existing.id }
        }
      }
      const id = `memory-${next++}`
      sent.push(message)
      if (message.idempotencyKey)
        byKey.set(message.idempotencyKey, { id, payload: payloadOf(message) })
      return { id }
    },
  }
}

/** The message without its key, in a stable form for comparison. */
function payloadOf({ idempotencyKey: _key, ...rest }: EmailMessage): string {
  return JSON.stringify(sorted({ ...rest, to: recipients(rest as EmailMessage) }))
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sorted(v)]),
    )
  }
  return value
}
