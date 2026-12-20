import { describe, expect, it, vi } from 'vitest'
import { idempotentEmail } from '../../hooks'
import type { EmailMessage } from '../../ports'
import { cloudflareEmail, memoryEmail, resendEmail, smtpEmail } from './index'

const message: EmailMessage = {
  to: 'ada@example.com',
  subject: 'Hello',
  html: '<p>Hi</p>',
  text: 'Hi',
  replyTo: 'support@example.com',
  headers: { 'X-Entry': 'e1' },
  tags: { addon: 'waitlist' },
  idempotencyKey: 'waitlist:e1:onApprove:1',
}

const never = () => new Promise<never>(() => {})

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('resendEmail', () => {
  it('posts the message with the bearer key and the idempotency header', async () => {
    const fetch = vi.fn(async () => jsonResponse(200, { id: 're_123' }))
    const port = resendEmail({ apiKey: 're_key', defaultFrom: 'team@example.com', fetch })
    expect(await port.send(message)).toEqual({ id: 're_123' })

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect(init.headers).toMatchObject({
      authorization: 'Bearer re_key',
      'content-type': 'application/json',
      'idempotency-key': 'waitlist:e1:onApprove:1',
    })
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'team@example.com',
      to: ['ada@example.com'],
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      reply_to: 'support@example.com',
      headers: { 'X-Entry': 'e1' },
      tags: [{ name: 'addon', value: 'waitlist' }],
    })
  })

  it('throws a short error with the status on a non-2xx answer', async () => {
    const fetch = vi.fn(async () =>
      jsonResponse(422, { name: 'validation_error', message: 'Invalid `from` field.' }),
    )
    const port = resendEmail({ apiKey: 'k', defaultFrom: 'a@example.com', fetch })
    await expect(port.send(message)).rejects.toThrow('Resend answered 422: Invalid `from` field.')

    const html = vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 }))
    await expect(
      resendEmail({ apiKey: 'k', defaultFrom: 'a@example.com', fetch: html }).send(message),
    ).rejects.toThrow(/Resend answered 502$/)
  })

  it('omits the idempotency header without a key, and needs a sender and a body', async () => {
    const fetch = vi.fn(async () => jsonResponse(200, { id: 're_1' }))
    const port = resendEmail({ apiKey: 'k', fetch })
    await port.send({ to: 'a@example.com', from: 'b@example.com', subject: 's', text: 't' })
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(init.headers).not.toHaveProperty('idempotency-key')

    await expect(port.send({ to: 'a@example.com', subject: 's', text: 't' })).rejects.toThrow(
      /from address/,
    )
    await expect(port.send({ to: 'a@example.com', from: 'b@e.com', subject: 's' })).rejects.toThrow(
      /html or a text body/,
    )
    await expect(port.send({ to: [], from: 'b@e.com', subject: 's', text: 't' })).rejects.toThrow(
      /recipient/,
    )
    expect(() => resendEmail({ apiKey: '' })).toThrow(/apiKey/)
  })
})

describe('cloudflareEmail', () => {
  it('delegates to the binding structured send', async () => {
    const send = vi.fn(async () => ({ messageId: 'cf-1' }))
    const port = cloudflareEmail({ binding: { send }, defaultFrom: 'team@example.com' })
    expect(await port.send(message)).toEqual({ id: 'cf-1' })
    expect(send).toHaveBeenCalledWith({
      from: 'team@example.com',
      to: 'ada@example.com',
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      replyTo: 'support@example.com',
      headers: { 'X-Entry': 'e1' },
    })
  })

  it('passes several recipients as a list and needs a binding', async () => {
    const send = vi.fn(async () => undefined)
    const port = cloudflareEmail({ binding: { send } })
    const result = await port.send({
      to: ['a@example.com', 'b@example.com'],
      from: 'team@example.com',
      subject: 's',
      text: 't',
    })
    expect(result).toEqual({ id: '' })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: ['a@example.com', 'b@example.com'] }),
    )
    expect(() => cloudflareEmail({ binding: {} as never })).toThrow(/send_email binding/)
  })
})

describe('smtpEmail', () => {
  it('delegates to the transport and traces the idempotency key in a header', async () => {
    const sendMail = vi.fn(async () => ({ messageId: '<m1@smtp>' }))
    const port = smtpEmail({ transport: { sendMail }, defaultFrom: 'team@example.com' })
    expect(await port.send(message)).toEqual({ id: '<m1@smtp>' })
    expect(sendMail).toHaveBeenCalledWith({
      from: 'team@example.com',
      to: ['ada@example.com'],
      subject: 'Hello',
      html: '<p>Hi</p>',
      text: 'Hi',
      replyTo: 'support@example.com',
      headers: { 'X-Entry': 'e1', 'X-Idempotency-Key': 'waitlist:e1:onApprove:1' },
    })
    expect(() => smtpEmail({ transport: {} as never })).toThrow(/sendMail/)
  })
})

describe('provider timeouts', () => {
  it('rejects when the binding or the transport stalls', async () => {
    const cf = cloudflareEmail({
      binding: { send: never },
      defaultFrom: 'a@example.com',
      timeoutMs: 5,
    })
    await expect(cf.send(message)).rejects.toThrow(/cloudflareEmail did not answer within 5 ms/)
    const smtp = smtpEmail({
      transport: { sendMail: never },
      defaultFrom: 'a@example.com',
      timeoutMs: 5,
    })
    await expect(smtp.send(message)).rejects.toThrow(/smtpEmail did not answer within 5 ms/)
  })
})

describe('memoryEmail', () => {
  it('records messages and keeps one per idempotency key', async () => {
    const port = memoryEmail()
    const first = await port.send(message)
    const again = await port.send({ ...message })
    await expect(port.send({ ...message, subject: 'Changed' })).rejects.toThrow(/different message/)
    await expect(port.send({ ...message, headers: { 'X-Entry': 'e2' } })).rejects.toThrow(
      /different message/,
    )
    await port.send({ ...message, to: [message.to as string] })
    await port.send({ ...message, idempotencyKey: undefined })
    expect(again).toEqual(first)
    expect(port.sent.map((m) => m.subject)).toEqual(['Hello', 'Hello'])
    port.clear()
    expect(port.sent).toEqual([])
  })
})

describe('idempotentEmail', () => {
  it('numbers the default keys per message and keeps an explicit key', async () => {
    const port = memoryEmail()
    const email = idempotentEmail(port, 'waitlist:e1:onApprove:1700000000000')
    const base = { to: 'a@example.com', from: 'b@example.com', subject: 's', text: 't' }
    await email.send(base)
    await email.send(base)
    await email.send({ ...base, idempotencyKey: 'mine' })
    expect(port.sent.map((m) => m.idempotencyKey)).toEqual([
      'waitlist:e1:onApprove:1700000000000',
      'waitlist:e1:onApprove:1700000000000:2',
      'mine',
    ])
  })
})
