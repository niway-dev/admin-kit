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
 * and returns the first id.
 *
 * @experimental
 */
export function memoryEmail(): MemoryEmail {
  const sent: EmailMessage[] = []
  const byKey = new Map<string, string>()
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
        if (existing) return { id: existing }
      }
      const id = `memory-${next++}`
      sent.push(message)
      if (message.idempotencyKey) byKey.set(message.idempotencyKey, id)
      return { id }
    },
  }
}
