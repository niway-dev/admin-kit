import type { EmailPort } from '../../ports'
import { assertBody, DEFAULT_TIMEOUT_MS, recipients, sender, withTimeout } from './shared'

/**
 * The part of an SMTP transport the kit uses; a Nodemailer transporter fits.
 * The kit never depends on Nodemailer itself.
 *
 * @experimental
 */
export type SmtpTransport = {
  sendMail(options: {
    from: string
    to: string[]
    subject: string
    html?: string
    text?: string
    replyTo?: string
    headers?: Record<string, string>
  }): Promise<{ messageId: string }>
}

/** @experimental */
export type SmtpEmailOptions = {
  transport: SmtpTransport
  defaultFrom?: string
  /** Bound on one send, in milliseconds. Default: 10000. */
  timeoutMs?: number
}

/**
 * Sends through a host-provided SMTP transport. SMTP has no idempotency key,
 * so `idempotencyKey` is sent as an `X-Idempotency-Key` header for tracing
 * only; it does not prevent a duplicate.
 *
 * @experimental
 */
export function smtpEmail(options: SmtpEmailOptions): EmailPort {
  if (!options.transport || typeof options.transport.sendMail !== 'function') {
    throw new Error('admin-kit: smtpEmail needs a transport with sendMail')
  }
  return {
    id: 'smtp',
    async send(message) {
      assertBody(message)
      const headers = {
        ...message.headers,
        ...(message.idempotencyKey ? { 'X-Idempotency-Key': message.idempotencyKey } : {}),
      }
      const info = await withTimeout(
        options.transport.sendMail({
          from: sender(message, options.defaultFrom, 'smtpEmail'),
          to: recipients(message),
          subject: message.subject,
          ...(message.html ? { html: message.html } : {}),
          ...(message.text ? { text: message.text } : {}),
          ...(message.replyTo ? { replyTo: message.replyTo } : {}),
          ...(Object.keys(headers).length > 0 ? { headers } : {}),
        }),
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        'smtpEmail',
      )
      return { id: info.messageId }
    },
  }
}
