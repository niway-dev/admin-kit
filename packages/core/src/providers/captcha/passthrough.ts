import type { CaptchaPort } from '../../ports'

/**
 * For a Better Auth host that already runs Better Auth's `captcha()` plugin on
 * the kit's endpoints. That plugin verifies the token before the endpoint runs,
 * so the kit neither requires nor redeems it again: a single-use Turnstile
 * token is never spent twice. Keep the `captcha()` plugin's `endpoints` list in
 * step with the routes that set `captcha: true`.
 *
 * @experimental
 */
export function betterAuthCaptchaPassthrough(): CaptchaPort {
  return {
    id: 'better-auth-captcha',
    passthrough: true,
    async verify() {
      return { ok: true }
    },
  }
}
