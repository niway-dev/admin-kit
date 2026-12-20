import { describe, expect, it, vi } from 'vitest'
import { assertValidActions } from './actions'
import { createHttpClient } from './client'
import { normalizeEmail } from './email'
import {
  additionalFieldsValidator,
  assertDistinctReferences,
  assertUntrustedInputCanFillRequired,
  describeFields,
  toDbField,
  untrustedFieldsShape,
  untrustedInputFields,
  validatePatch,
} from './fields'
import { fireHook } from './hooks'
import { toApiError } from './better-auth'
import { KitError, requireAdmin, roleAdminCheck, type HostAdapter, type HostUser } from './host'
import { policies } from './policies'
import { canTransition } from './lifecycle'
import { signToken, verifyToken } from './token'

describe('lifecycle', () => {
  it('only lets a pending entry be decided, and only an approved one complete', () => {
    expect(canTransition('pending', 'approve')).toBe(true)
    expect(canTransition('pending', 'reject')).toBe(true)
    expect(canTransition('approved', 'complete')).toBe(true)

    expect(canTransition('approved', 'reject')).toBe(false)
    expect(canTransition('rejected', 'approve')).toBe(false)
    expect(canTransition('pending', 'complete')).toBe(false)
    expect(canTransition('completed', 'approve')).toBe(false)
  })
})

describe('normalizeEmail', () => {
  it('trims and lowercases but keeps plus-tags and dots', () => {
    expect(normalizeEmail('  Ada.Lovelace+News@Example.COM ')).toBe('ada.lovelace+news@example.com')
  })
})

describe('additional fields', () => {
  const fields = {
    plan: { type: ['free', 'pro'], required: true },
    seats: { type: 'number' },
    since: { type: 'date' },
  } as const

  it('validates required, enum, type and unknown keys', () => {
    const schema = additionalFieldsValidator(fields)
    expect(schema.safeParse({ plan: 'pro' }).success).toBe(true)
    expect(schema.safeParse({}).success).toBe(false)
    expect(schema.safeParse({ plan: 'gold' }).success).toBe(false)
    expect(schema.safeParse({ plan: 'free', seats: '3' }).success).toBe(false)
    expect(schema.safeParse({ plan: 'free', extra: 1 }).success).toBe(false)
    expect(schema.parse({ plan: 'free', since: '2026-01-01T00:00:00Z' }).since).toBeInstanceOf(Date)
  })

  it('maps to database fields, defaulting references to set null on id', () => {
    expect(toDbField({ type: ['a', 'b'], required: true })).toEqual({
      type: ['a', 'b'],
      required: true,
      input: true,
    })
    expect(toDbField({ type: 'string', references: { model: 'organization' } }).references).toEqual(
      {
        model: 'organization',
        field: 'id',
        onDelete: 'set null',
      },
    )
  })

  it('cascades a required reference by default, so the NOT NULL column survives a delete', () => {
    expect(
      toDbField({ type: 'string', required: true, references: { model: 'organization' } })
        .references?.onDelete,
    ).toBe('cascade')
    expect(
      toDbField({
        type: 'string',
        required: true,
        references: { model: 'organization', onDelete: 'restrict' },
      }).references?.onDelete,
    ).toBe('restrict')
  })

  it('rejects a required reference that would be set to null or default on delete', () => {
    for (const onDelete of ['set null', 'set default'] as const) {
      expect(() =>
        toDbField({
          type: 'string',
          required: true,
          references: { model: 'organization', onDelete },
        }),
      ).toThrow(/required|set default/)
    }
    expect(
      toDbField({
        type: 'string',
        references: { model: 'organization', onDelete: 'set null' },
      }).references?.onDelete,
    ).toBe('set null')
  })

  it('rejects two references to one model, which Prisma cannot express', () => {
    expect(() =>
      assertDistinctReferences({ owner: { type: 'string', references: { model: 'user' } } }, [
        'user',
      ]),
    ).toThrow(/already references/)
    expect(() =>
      assertDistinctReferences(
        {
          a: { type: 'string', references: { model: 'organization' } },
          b: { type: 'string', references: { model: 'organization' } },
        },
        ['user'],
      ),
    ).toThrow(/"organization"/)
    expect(() =>
      assertDistinctReferences({ a: { type: 'string', references: { model: 'organization' } } }, [
        'user',
      ]),
    ).not.toThrow()
  })

  it('describes fields for the panel', () => {
    expect(describeFields(fields)).toEqual([
      { name: 'plan', label: 'plan', type: 'enum', required: true, options: ['free', 'pro'] },
      { name: 'seats', label: 'seats', type: 'number', required: false },
      { name: 'since', label: 'since', type: 'date', required: false },
    ])
  })
})

describe('roleAdminCheck', () => {
  const check = roleAdminCheck(['admin', 'owner'])
  const as = (role: string | null) => check({ user: { id: '1', email: 'a@b.c', role }, ctx: null })

  it('accepts any listed role in a comma-separated list', () => {
    expect(as('user, owner')).toBe(true)
    expect(as('admin')).toBe(true)
  })

  it('rejects other roles and a missing role', () => {
    expect(as('user')).toBe(false)
    expect(as('administrator')).toBe(false)
    expect(as(null)).toBe(false)
  })
})

describe('fireHook', () => {
  it('logs a failing hook instead of throwing', async () => {
    const logger = { error: vi.fn(), warn: vi.fn() }
    await fireHook('onJoin', () => Promise.reject(new Error('boom')), {}, { request: null, logger })
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('assertValidActions', () => {
  it('requires unique kebab-case ids', () => {
    const ok = { label: 'x', handler: () => {} }
    expect(() => assertValidActions([{ id: 'send-invite', ...ok }])).not.toThrow()
    expect(() => assertValidActions([{ id: 'Send', ...ok }])).toThrow(/kebab-case/)
    expect(() =>
      assertValidActions([
        { id: 'a', ...ok },
        { id: 'a', ...ok },
      ]),
    ).toThrow(/duplicate/)
  })
})

const respond = (status: number, body: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }))

describe('createHttpClient', () => {
  it('returns data on success and builds the URL from base, path and query', async () => {
    const fetch = respond(200, { total: 2 })
    const http = createHttpClient({ baseURL: 'https://app.test', fetch })

    const result = await http.get('/waitlist/list', { limit: 5, status: undefined })

    expect(result).toEqual({ data: { total: 2 }, error: null })
    expect(fetch.mock.calls[0]![0]).toBe('https://app.test/api/auth/waitlist/list?limit=5')
  })

  it('returns the error body instead of throwing on an HTTP error', async () => {
    const http = createHttpClient({ fetch: respond(403, { code: 'NOT_AN_ADMIN', message: 'no' }) })
    expect(await http.post('/waitlist/approve', { id: '1' })).toEqual({
      data: null,
      error: { status: 403, code: 'NOT_AN_ADMIN', message: 'no' },
    })
  })
})

describe('signed tokens', () => {
  it('round-trips a payload and refuses another secret, purpose, a tampered or expired token', async () => {
    const token = await signToken('secret-a', 'purpose', { entryId: 'e1', email: 'a@x.dev' }, 60)
    expect(await verifyToken('secret-a', 'purpose', token)).toEqual({
      entryId: 'e1',
      email: 'a@x.dev',
    })
    expect(await verifyToken('secret-b', 'purpose', token)).toBeNull()
    expect(await verifyToken('secret-a', 'other', token)).toBeNull()
    const [body, signature] = token.split('.')
    expect(await verifyToken('secret-a', 'purpose', `${body}A.${signature}`)).toBeNull()
    expect(await verifyToken('secret-a', 'purpose', 'not.a.token')).toBeNull()
    const expired = await signToken('secret-a', 'purpose', { entryId: 'e1' }, -1)
    expect(await verifyToken('secret-a', 'purpose', expired)).toBeNull()
  })

  it('treats malformed base64 as invalid instead of throwing', async () => {
    // A length of 1 mod 4 makes `atob` throw.
    await expect(verifyToken('secret-a', 'purpose', 'x.A')).resolves.toBeNull()
    await expect(verifyToken('secret-a', 'purpose', 'A.x')).resolves.toBeNull()
  })

  it('rejects a tampered signature', async () => {
    const token = await signToken('secret-a', 'purpose', { entryId: 'e1' }, 60)
    const [body, signature] = token.split('.')
    const flipped = signature!.startsWith('A')
      ? `B${signature!.slice(1)}`
      : `A${signature!.slice(1)}`
    await expect(verifyToken('secret-a', 'purpose', `${body}.${flipped}`)).resolves.toBeNull()
  })

  it('rejects a token signed for another purpose', async () => {
    const token = await signToken('secret-a', 'purpose', { entryId: 'e1' }, 60)
    await expect(verifyToken('secret-a', 'other', token)).resolves.toBeNull()
  })

  it('rejects an expired token', async () => {
    const token = await signToken('secret-a', 'purpose', { entryId: 'e1' }, -1)
    await expect(verifyToken('secret-a', 'purpose', token)).resolves.toBeNull()
  })
})

describe('requireAdmin with an access config', () => {
  const host = (user: HostUser | null) =>
    ({
      id: 'test',
      getUser: async () => user,
      request: () => null,
      logger: () => ({ error: vi.fn(), warn: vi.fn() }),
    }) as unknown as HostAdapter<unknown>
  const ada: HostUser = { id: 'u1', email: 'ada@niway.dev', adminSince: new Date('2026-01-01') }

  it('returns the user when the chain grants', async () => {
    const access = { policies: [policies.adminSince()] }
    expect(await requireAdmin(host(ada), {}, access)).toBe(ada)
  })

  it('throws 403 POLICY_DENIED with the denying policy id', async () => {
    const access = { policies: [policies.users(['someone-else'])] }
    const error = await requireAdmin(host(ada), {}, access).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(KitError)
    expect(error).toMatchObject({
      status: 'FORBIDDEN',
      code: 'POLICY_DENIED',
      message: 'Access policy denied',
      details: { policy: 'users' },
    })
  })

  it('still answers 401 without a session, before any policy runs', async () => {
    const check = vi.fn(() => true)
    const error = await requireAdmin(
      host(null),
      {},
      {
        policies: [policies.custom('x', check)],
      },
    ).catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 'UNAUTHORIZED' })
    expect(check).not.toHaveBeenCalled()
  })

  it('keeps the function check behaviour', async () => {
    const error = await requireAdmin(host(ada), {}, () => false).catch((e: unknown) => e)
    expect(error).toMatchObject({ status: 'FORBIDDEN', code: 'NOT_AN_ADMIN' })
    expect((error as KitError).details).toBeUndefined()
  })

  it('passes the request to the policies', async () => {
    const request = new Request('https://a.test')
    const seen = vi.fn(() => true)
    const h = { ...host(ada), request: () => request } as unknown as HostAdapter<unknown>
    await requireAdmin(h, {}, { policies: [policies.custom('x', seen)] })
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ request }))
  })
})

describe('toApiError', () => {
  it('puts the denying policy in the response body', () => {
    const error = new KitError('FORBIDDEN', 'POLICY_DENIED', 'Access policy denied', {
      policy: 'users',
    })
    try {
      toApiError(error)
      expect.unreachable()
    } catch (thrown) {
      expect((thrown as { body: unknown }).body).toMatchObject({
        code: 'POLICY_DENIED',
        message: 'Access policy denied',
        policy: 'users',
      })
    }
  })
})

describe('server-only fields (input: false)', () => {
  const fields = {
    company: { type: 'string' },
    sentAt: { type: 'date', input: false },
    plan: { type: ['free', 'pro'], required: true },
  } as const

  it('keeps them out of untrusted input and refuses them with a clear error', async () => {
    expect(Object.keys(untrustedInputFields(fields))).toEqual(['company', 'plan'])
    const { z } = await import('zod')
    const shape = z.object(untrustedFieldsShape(fields)).strict()
    expect(shape.safeParse({ plan: 'free', company: 'Acme' }).success).toBe(true)
    const forged = shape.safeParse({ plan: 'free', sentAt: '2026-01-01' })
    expect(forged.success).toBe(false)
    expect(JSON.stringify(forged.error?.issues)).toMatch(/server-only/)
  })

  it('marks the database field as not input and refuses required + input: false', () => {
    expect(toDbField({ type: 'date', input: false })).toMatchObject({ input: false })
    expect(() =>
      assertUntrustedInputCanFillRequired(
        { x: { type: 'date', required: true, input: false } },
        'join',
      ),
    ).toThrow(/server-only/)
    expect(() => assertUntrustedInputCanFillRequired(fields, 'join')).not.toThrow()
  })

  it('validates a patch: declared fields only, typed, null clears, undefined is skipped', () => {
    expect(
      validatePatch(fields, { sentAt: '2026-01-01T00:00:00Z', company: null, plan: undefined }),
    ).toEqual({
      sentAt: new Date('2026-01-01T00:00:00Z'),
      company: null,
    })
    expect(() => validatePatch(fields, { status: 'approved' })).toThrow(/not a declared/)
    expect(() => validatePatch(fields, { toString: 'x' })).toThrow(/not a declared/)
    expect(() => validatePatch(fields, { plan: 'gold' })).toThrow(/invalid value for "plan"/)
    expect(() => validatePatch(fields, { plan: null })).toThrow(/"plan" is required/)
    // A date validator would coerce null to 1970-01-01; a required field refuses it first.
    expect(() =>
      validatePatch({ startsAt: { type: 'date', required: true } }, { startsAt: null }),
    ).toThrow(/"startsAt" is required and cannot be cleared/)
  })
})
