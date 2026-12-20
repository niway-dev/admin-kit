import type { CaptchaPort } from '../../ports'

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
/** Turnstile tokens are at most 2048 characters; a longer one is rejected without a call. */
const MAX_TOKEN_LENGTH = 2048

/** @experimental */
export type TurnstileCaptchaOptions = {
  /** The widget's secret key. */
  secretKey: string
  /** When set, a token issued for another hostname fails with `hostname-mismatch`. */
  expectedHostname?: string
  /** When set, a token issued for another widget action fails with `action-mismatch`. */
  expectedAction?: string
  /** Any fetch-compatible function. Defaults to the global `fetch`. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** Bound on the siteverify call, in milliseconds. Default: 10000. A custom `fetch` must honour `signal`. */
  timeoutMs?: number
}

type SiteverifyAnswer = {
  success?: boolean
  'error-codes'?: string[]
  hostname?: string
  action?: string
}

/**
 * Verifies Cloudflare Turnstile tokens with the siteverify API, over `fetch`
 * only. It reads the token from `x-captcha-response`, the header
 * `<WaitlistForm />` sends. It fails closed: a network error, a timeout or an unreadable answer is
 * a failed verification (`siteverify-unavailable`), never a pass.
 *
 * @experimental
 */
export function turnstileCaptcha(options: TurnstileCaptchaOptions): CaptchaPort {
  if (!options.secretKey) throw new Error('admin-kit: turnstileCaptcha needs a secretKey')
  const doFetch = options.fetch ?? ((url, init) => fetch(url, init))
  const timeoutMs = options.timeoutMs ?? 10_000
  return {
    id: 'turnstile',
    async verify({ token, remoteIp }) {
      if (token.length > MAX_TOKEN_LENGTH) return { ok: false, code: 'invalid-input-response' }
      const form = new URLSearchParams({ secret: options.secretKey, response: token })
      if (remoteIp) form.set('remoteip', remoteIp)
      let answer: SiteverifyAnswer
      try {
        const response = await doFetch(SITEVERIFY, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!response.ok) return { ok: false, code: 'siteverify-unavailable' }
        const parsed: unknown = await response.json()
        if (typeof parsed !== 'object' || parsed === null) {
          return { ok: false, code: 'siteverify-unavailable' }
        }
        answer = parsed as SiteverifyAnswer
      } catch {
        return { ok: false, code: 'siteverify-unavailable' }
      }
      if (answer.success !== true) {
        return { ok: false, code: answer['error-codes']?.[0] ?? 'verification-failed' }
      }
      if (options.expectedHostname && answer.hostname !== options.expectedHostname) {
        return { ok: false, code: 'hostname-mismatch' }
      }
      if (options.expectedAction && answer.action !== options.expectedAction) {
        return { ok: false, code: 'action-mismatch' }
      }
      return { ok: true }
    },
  }
}
