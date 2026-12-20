import type { EmailPort } from '../../ports'
import { assertBody, recipients, sender } from './shared'

/** @experimental */
export type ResendEmailOptions = {
  apiKey: string
  /** Used when a message has no `from`. */
  defaultFrom?: string
  /** Default: the global `fetch`. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Default: `https://api.resend.com`. */
  baseUrl?: string
  /** Aborts a slow request. Default: 10 000 ms. */
  timeoutMs?: number
}

/**
 * Sends through Resend's HTTP API with `fetch` alone, so it runs on Workers,
 * Bun and Node. `idempotencyKey` becomes the `Idempotency-Key` header: a retry
 * with the same key within Resend's window sends nothing new.
 *
 * @experimental
 */
export function resendEmail(options: ResendEmailOptions): EmailPort {
  if (!options.apiKey) throw new Error('admin-kit: resendEmail needs an apiKey')
  const baseUrl = (options.baseUrl ?? 'https://api.resend.com').replace(/\/+$/, '')
  return {
    id: 'resend',
    async send(message) {
      assertBody(message)
      const doFetch = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init))
      const body = {
        from: sender(message, options.defaultFrom, 'resendEmail'),
        to: recipients(message),
        subject: message.subject,
        ...(message.html ? { html: message.html } : {}),
        ...(message.text ? { text: message.text } : {}),
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
        ...(message.tags
          ? { tags: Object.entries(message.tags).map(([name, value]) => ({ name, value })) }
          : {}),
      }
      const response = await doFetch(`${baseUrl}/emails`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
          ...(message.idempotencyKey ? { 'idempotency-key': message.idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
      })
      const data = (await response.json().catch(() => null)) as {
        id?: unknown
        message?: unknown
        name?: unknown
      } | null
      if (!response.ok) {
        const reason = typeof data?.message === 'string' ? data.message.slice(0, 200) : ''
        throw new Error(
          `admin-kit: Resend answered ${response.status}${reason ? `: ${reason}` : ''}`,
        )
      }
      if (typeof data?.id !== 'string') throw new Error('admin-kit: Resend returned no email id')
      return { id: data.id }
    },
  }
}
