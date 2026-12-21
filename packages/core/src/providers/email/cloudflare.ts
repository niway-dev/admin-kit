import type { EmailPort } from '../../ports'
import { assertBody, DEFAULT_TIMEOUT_MS, recipients, sender, withTimeout } from './shared'

/**
 * The structured `send()` of a Cloudflare Email Service `send_email` binding.
 * The legacy `EmailMessage` (raw MIME) form is not supported here.
 *
 * @experimental
 */
export type CloudflareSendEmailBinding = {
  send(message: {
    from: string
    to: string | string[]
    subject: string
    html?: string
    text?: string
    replyTo?: string
    headers?: Record<string, string>
  }): Promise<{ messageId?: string } | void>
}

/** @experimental */
export type CloudflareEmailOptions = {
  binding: CloudflareSendEmailBinding
  /** Used when a message has no `from`; must be an allowed sender of the binding. */
  defaultFrom?: string
  /** Bound on one send, in milliseconds. Default: 10000. */
  timeoutMs?: number
}

/**
 * Sends through a Cloudflare Workers `send_email` binding. The binding has no
 * idempotency key, so `idempotencyKey` is not forwarded; a hook that may be
 * retried should record what it sent with `ctx.patch`.
 *
 * @experimental
 */
export function cloudflareEmail(options: CloudflareEmailOptions): EmailPort {
  if (!options.binding || typeof options.binding.send !== 'function') {
    throw new Error('admin-kit: cloudflareEmail needs a send_email binding')
  }
  return {
    id: 'cloudflare-email',
    async send(message) {
      assertBody(message)
      const to = recipients(message)
      const result = await withTimeout(
        options.binding.send({
          from: sender(message, options.defaultFrom, 'cloudflareEmail'),
          to: to.length === 1 ? to[0]! : to,
          subject: message.subject,
          ...(message.html ? { html: message.html } : {}),
          ...(message.text ? { text: message.text } : {}),
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
          ...(message.headers ? { headers: message.headers } : {}),
        }),
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        'cloudflareEmail',
      )
      return { id: (result && result.messageId) || '' }
    },
  }
}
