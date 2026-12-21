import type { CaptchaPort, CaptchaVerifyInput } from '../../ports'

/** @experimental */
export type TestCaptcha = CaptchaPort & {
  /** Every token the router asked to verify, in order. */
  readonly tokens: string[]
}

/**
 * A deterministic captcha for tests. `verdict` is `true` (every token passes),
 * `false` (every token fails with `test-rejected`) or a function of the input.
 *
 * @experimental
 */
export function testCaptcha(
  verdict: boolean | ((input: CaptchaVerifyInput) => boolean) = true,
): TestCaptcha {
  const tokens: string[] = []
  return {
    id: 'test',
    tokens,
    async verify(input) {
      tokens.push(input.token)
      const ok = typeof verdict === 'function' ? verdict(input) : verdict
      return ok ? { ok: true } : { ok: false, code: 'test-rejected' }
    },
  }
}
