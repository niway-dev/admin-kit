import type { EmailMessage } from '../../ports'

/** The recipients as a non-empty list. */
export function recipients(message: EmailMessage): string[] {
  const to = typeof message.to === 'string' ? [message.to] : [...message.to]
  if (to.length === 0) throw new Error('admin-kit: an email needs at least one recipient')
  return to
}

/** The sender: the message's own, else the provider default. */
export function sender(message: EmailMessage, defaultFrom: string | undefined, provider: string) {
  const from = message.from ?? defaultFrom
  if (!from)
    throw new Error(`admin-kit: ${provider} needs a from address (message.from or defaultFrom)`)
  return from
}

/** Default bound on one provider call, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 10_000

/**
 * Rejects when `work` takes longer than `ms`. Hooks run inside the request that
 * caused the transition, so a stalled transport must not hold it open. The
 * underlying call is not cancelled; the message may still be delivered.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, provider: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`admin-kit: ${provider} did not answer within ${ms} ms`)),
      ms,
    )
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

export function assertBody(message: EmailMessage) {
  if (!message.html && !message.text) {
    throw new Error('admin-kit: an email needs an html or a text body')
  }
}
