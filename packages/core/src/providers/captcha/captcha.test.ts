import { describe, expect, it, vi } from 'vitest'
import { betterAuthCaptchaPassthrough, testCaptcha, turnstileCaptcha } from './index'

const request = new Request('https://app.test/api/auth/waitlist/join', { method: 'POST' })

function siteverify(status: number, body: unknown) {
  return vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
  )
}

describe('turnstileCaptcha', () => {
  it('posts the secret, the token and the client address as a form', async () => {
    const fetch = siteverify(200, { success: true, hostname: 'app.test', action: 'join' })
    const captcha = turnstileCaptcha({
      secretKey: 'sk',
      expectedHostname: 'app.test',
      expectedAction: 'join',
      fetch,
    })
    expect(await captcha.verify({ token: 'tok', remoteIp: '203.0.113.9', request })).toEqual({
      ok: true,
    })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify')
    expect(init.method).toBe('POST')
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      secret: 'sk',
      response: 'tok',
      remoteip: '203.0.113.9',
    })
  })

  it('reports the first error code of a failed verification', async () => {
    const captcha = turnstileCaptcha({
      secretKey: 'sk',
      fetch: siteverify(200, { success: false, 'error-codes': ['timeout-or-duplicate'] }),
    })
    expect(await captcha.verify({ token: 'tok', request })).toEqual({
      ok: false,
      code: 'timeout-or-duplicate',
    })
  })

  it('refuses a token issued for another hostname or action', async () => {
    const fetch = siteverify(200, { success: true, hostname: 'evil.test', action: 'login' })
    expect(
      await turnstileCaptcha({ secretKey: 'sk', expectedHostname: 'app.test', fetch }).verify({
        token: 'tok',
        request,
      }),
    ).toEqual({ ok: false, code: 'hostname-mismatch' })
    expect(
      await turnstileCaptcha({ secretKey: 'sk', expectedAction: 'join', fetch }).verify({
        token: 'tok',
        request,
      }),
    ).toEqual({ ok: false, code: 'action-mismatch' })
  })

  it('fails closed on a network error, a 5xx or an unreadable answer', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('network')
    })
    const unreadable = vi.fn(async () => new Response('<html>', { status: 200 }))
    for (const fetch of [down, siteverify(503, {}), unreadable, siteverify(200, null)]) {
      expect(
        await turnstileCaptcha({ secretKey: 'sk', fetch }).verify({ token: 't', request }),
      ).toEqual({
        ok: false,
        code: 'siteverify-unavailable',
      })
    }
  })

  it('fails closed when siteverify does not answer in time', async () => {
    const hang = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason))
        }),
    )
    const captcha = turnstileCaptcha({ secretKey: 'sk', fetch: hang, timeoutMs: 5 })
    expect(await captcha.verify({ token: 't', request })).toEqual({
      ok: false,
      code: 'siteverify-unavailable',
    })
  })

  it('rejects an oversized token without a call and needs a secret', async () => {
    const fetch = siteverify(200, { success: true })
    expect(
      await turnstileCaptcha({ secretKey: 'sk', fetch }).verify({
        token: 'x'.repeat(2049),
        request,
      }),
    ).toEqual({ ok: false, code: 'invalid-input-response' })
    expect(fetch).not.toHaveBeenCalled()
    expect(() => turnstileCaptcha({ secretKey: '' })).toThrow(/secretKey/)
  })
})

describe('betterAuthCaptchaPassthrough', () => {
  it('is a passthrough, so the router neither requires nor redeems the token', async () => {
    const captcha = betterAuthCaptchaPassthrough()
    expect(captcha.passthrough).toBe(true)
    expect(await captcha.verify({ token: '', request })).toEqual({ ok: true })
  })
})

describe('testCaptcha', () => {
  it('records tokens and answers the given verdict', async () => {
    const pass = testCaptcha()
    expect(await pass.verify({ token: 'a', request })).toEqual({ ok: true })
    expect(pass.tokens).toEqual(['a'])
    expect(await testCaptcha(false).verify({ token: 'a', request })).toEqual({
      ok: false,
      code: 'test-rejected',
    })
    const byToken = testCaptcha(({ token }) => token === 'good')
    expect((await byToken.verify({ token: 'bad', request })).ok).toBe(false)
  })
})
