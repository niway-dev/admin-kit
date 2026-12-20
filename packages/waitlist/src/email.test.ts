import { memoryEmail } from '@admin-kit/core/providers/email'
import { describe, expect, it } from 'vitest'
import { waitlist } from './plugin'
import { createHarness } from './test-harness'

describe('ctx.email in waitlist hooks', () => {
  it('sends from a hook, and an operator retry reuses the idempotency key', async () => {
    const mail = memoryEmail()
    let failing = true
    const h = await createHarness(
      waitlist({
        email: mail,
        hooks: {
          async onApprove({ entry }, ctx) {
            await ctx.email!.send({
              from: 'team@example.com',
              to: entry.email,
              subject: 'You are in',
              text: 'Welcome',
            })
            // The email went out, then something after it failed.
            if (failing) throw new Error('crm down')
          },
        },
      }),
    )
    const adminHeaders = await h.sessionFor('admin@example.com', 'admin')
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const { entries } = await h.auth.api.waitlistList({ headers: adminHeaders, query: {} })
    const id = entries[0]!.id

    const approved = await h.auth.api.waitlistApprove({ headers: adminHeaders, body: { id } })
    expect(approved.hookError).toBe('crm down')

    failing = false
    await h.auth.api.waitlistRetryHook({ headers: adminHeaders, body: { ids: [id] } })

    // One message: the retry sent the same key, so the provider kept the first.
    expect(mail.sent).toHaveLength(1)
    expect(mail.sent[0]).toMatchObject({
      to: 'ada@example.com',
      idempotencyKey: expect.stringMatching(new RegExp(`^waitlist:${id}:onApprove:\\d+$`)),
    })
  })

  it('leaves ctx.email undefined without an email option', async () => {
    let seen: unknown = 'unset'
    const h = await createHarness(
      waitlist({
        hooks: {
          onJoin(_payload, ctx) {
            seen = ctx.email
          },
        },
      }),
    )
    await h.auth.api.waitlistJoin({ body: { email: 'bob@example.com' } })
    expect(seen).toBeUndefined()
  })
})
