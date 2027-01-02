// Limited sign-up codes. One row holds a code and every claim on it, and each
// change is one compare-and-swap on that row's `version`. The usage cap and "one
// claim per person" are therefore decided by a single atomic write: no
// transaction, unique index or lock is relied on.

import { type HostAdapter, type HostUser, KitError } from '@admin-kit/core'
import {
  INVITE_CODE_MODEL,
  type InviteCodeAtomic,
  type InviteCodeRow,
  type InviteCodeStatus,
  MAX_CODE_EXPIRY,
} from './model'
import type { ActivityActor } from './service'

export const DEFAULT_CODE_PAGE = 25
export const MAX_CODE_PAGE = 100
/** A lost write means someone else's succeeded; past this many the caller retries. */
const MAX_ATTEMPTS = 50
const MAX_BACKOFF_MS = 40
/** 16 random bytes as base64url. */
const CODE = /^[A-Za-z0-9_-]{22}$/
const MAX_REQUEST_ID = 200
const MAX_SUBJECT = 320

/** What your sign-up flow says about one attempt. */
export type InviteClaim = {
  /** The code the visitor brought. */
  code: string
  /** Yours, and the same on every retry of one sign-up. */
  requestId: string
  /**
   * Who is signing up, as your flow has verified it: a provider's subject, your
   * account id, or an address it has just proven. Never one merely typed in.
   */
  subject: string
}

export type InviteReservation =
  | {
      ok: true
      /** This person already redeemed the code with this request. */
      committed: boolean
      /** When the held use returns to the code; null once committed. */
      holdExpiresAt: Date | null
    }
  | { ok: false }

/** One code as an admin sees it: no digest and no claims. */
export type PeopleInviteCode = {
  id: string
  label: string | null
  maxUses: number
  /** Finished sign-ups. Null when the stored claims cannot be read. */
  used: number | null
  /** Sign-ups under way, each holding a use. */
  held: number
  /** Uses a new sign-up could take now; zero for a code that takes none. */
  remaining: number
  status: InviteCodeStatus
  createdBy: ActivityActor
  createdAt: Date
  expiresAt: Date | null
  revokedAt: Date | null
}

export type PeopleInviteCodes = { inviteCodes: PeopleInviteCode[]; total: number }

export type CreatedInviteCode = {
  inviteCode: PeopleInviteCode
  /** Shown this once: only its digest is stored. */
  code: string
  link: string | null
}

/** `[claim key, request key, end of the hold in epoch seconds, or 0 once committed]` */
type Claim = [string, string, number]

const isClaim = (value: unknown): value is Claim =>
  Array.isArray(value) &&
  value.length === 3 &&
  typeof value[0] === 'string' &&
  typeof value[1] === 'string' &&
  Number.isSafeInteger(value[2])

/** Null for anything else than what was written: such a code takes no sign-ups. */
function parseClaims(stored: unknown): Claim[] | null {
  if (typeof stored !== 'string') return null
  try {
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) && parsed.every(isClaim) ? parsed : null
  } catch {
    return null
  }
}

const isCommitted = (claim: Claim) => claim[2] === 0
/** A hold past its end is abandoned: it counts for nothing and the next write drops it. */
const live = (claims: Claim[]) =>
  claims.filter((claim) => isCommitted(claim) || claim[2] * 1000 > Date.now())

const timeOf = (value: Date | string | null | undefined) =>
  value ? new Date(value).getTime() : null

const isExpired = (row: InviteCodeRow) => {
  const end = timeOf(row.expiresAt)
  return end !== null && !(end > Date.now())
}

/** Whether the code still takes sign-ups, whatever its count. */
const isOpen = (row: InviteCodeRow) => !row.revokedAt && !isExpired(row)

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** `signUpUrl` with `invite=<code>` in its query, before any fragment. */
function inviteLink(signUpUrl: string | null, code: string) {
  if (!signUpUrl) return null
  const hash = signUpUrl.indexOf('#')
  const base = hash < 0 ? signUpUrl : signUpUrl.slice(0, hash)
  const fragment = hash < 0 ? '' : signUpUrl.slice(hash)
  return `${base}${base.includes('?') ? '&' : '?'}invite=${code}${fragment}`
}

const unavailable = () =>
  new KitError(
    'BAD_REQUEST',
    'INVITE_CODES_UNAVAILABLE',
    'Invite codes cannot enforce a usage cap here: no atomic write is configured, or this ' +
      'database adapter has no confirmed one',
  )
const busy = () =>
  new KitError('CONFLICT', 'INVITE_CODE_BUSY', 'The invite code is busy. Try again.')
const badInput = (code: string, message: string) => new KitError('BAD_REQUEST', code, message)

/** A host mistake, not a visitor's: refuse loudly. */
function assertAttempt({ requestId, subject }: InviteClaim) {
  if (typeof requestId !== 'string' || !requestId || requestId.length > MAX_REQUEST_ID) {
    throw badInput('INVALID_REQUEST_ID', `requestId must be 1 to ${MAX_REQUEST_ID} characters`)
  }
  if (typeof subject !== 'string' || !subject || subject.length > MAX_SUBJECT) {
    throw badInput('INVALID_SUBJECT', `subject must be 1 to ${MAX_SUBJECT} characters`)
  }
}

const reservation = (claim: Claim): InviteReservation => ({
  ok: true,
  committed: isCommitted(claim),
  holdExpiresAt: isCommitted(claim) ? null : new Date(claim[2] * 1000),
})

function expiryOf(value: string | undefined) {
  if (value === undefined) return null
  const expiresAt = new Date(value)
  if (!(expiresAt.getTime() > Date.now())) {
    throw badInput('EXPIRY_IN_PAST', 'The expiry must be in the future')
  }
  if (expiresAt > MAX_CODE_EXPIRY) {
    throw badInput('EXPIRY_TOO_LATE', 'The expiry must be before 19 January 2038')
  }
  return expiresAt
}

/** What one attempt at a write decided: the answer, and the values to store, if any. */
type Decision<T> = { result: T; values?: Partial<InviteCodeRow> }

export function createInviteCodeService<Ctx>({
  host,
  atomic,
  holdSeconds,
  signUpUrl,
  actorsOf,
}: {
  host: HostAdapter<Ctx>
  atomic: InviteCodeAtomic<Ctx> | undefined
  holdSeconds: number
  signUpUrl: string | null
  actorsOf: (ctx: Ctx, ids: string[]) => Promise<ReadonlyMap<string, ActivityActor>>
}) {
  const store = (ctx: Ctx) => host.store<InviteCodeRow>(ctx, INVITE_CODE_MODEL)

  const supported = (ctx: Ctx) => atomic !== undefined && (atomic.supports?.(ctx) ?? true)

  function assertSupported(ctx: Ctx) {
    if (!supported(ctx)) throw unavailable()
  }

  /**
   * Reads the row, decides, and writes only while nobody else has written since
   * the read. A lost write reads again, so a decision is never made on old claims.
   */
  async function change<T>(
    ctx: Ctx,
    where: { field: 'id' | 'codeHash'; value: string },
    decide: (row: InviteCodeRow | null) => Decision<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const row = await store(ctx).findOne([where])
      const { result, values } = decide(row)
      if (!row || !values) return result
      const written = await atomic!.compareAndSet(ctx, {
        id: row.id,
        version: Number(row.version),
        values,
      })
      if (written) return result
      const wait = Math.random() * Math.min(MAX_BACKOFF_MS, 2 ** attempt)
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
    throw busy()
  }

  /** The row's live claims, or null when they cannot be read (logged). */
  function claimsOf(ctx: Ctx, row: InviteCodeRow) {
    const claims = parseClaims(row.claims)
    if (claims) return live(claims)
    host.logger(ctx).error('admin-kit: unreadable invite code claims', { id: row.id })
    return null
  }

  /** Runs `decide` for one sign-up. The answer to a code that cannot exist is `refused`. */
  async function forSignUp<T>(
    ctx: Ctx,
    input: InviteClaim,
    refused: T,
    decide: (state: {
      row: InviteCodeRow
      claims: Claim[]
      claimKey: string
      requestKey: string
      mine: Claim | undefined
    }) => Decision<T>,
  ): Promise<T> {
    if (!supported(ctx)) return refused
    assertAttempt(input)
    const { code, requestId, subject } = input
    if (typeof code !== 'string' || !CODE.test(code)) return refused
    const codeHash = await digest(code)
    // Keyed by the code, so one person's claims cannot be matched across codes.
    const [claimKey, requestKey] = await Promise.all(
      [`subject\n${subject}`, `request\n${requestId}`].map(async (value) =>
        (await digest(`${codeHash}\n${value}`)).slice(0, 32),
      ),
    )
    return change(ctx, { field: 'codeHash', value: codeHash }, (row) => {
      const claims = row && claimsOf(ctx, row)
      if (!row || !claims) return { result: refused }
      const mine = claims.find((claim) => claim[0] === claimKey && claim[1] === requestKey)
      return decide({ row, claims, claimKey: claimKey!, requestKey: requestKey!, mine })
    })
  }

  /** Holds one use for this sign-up. Repeating it changes nothing. */
  function reserve(ctx: Ctx, input: InviteClaim): Promise<InviteReservation> {
    return forSignUp<InviteReservation>(
      ctx,
      input,
      { ok: false },
      ({ row, claims, claimKey, requestKey, mine }) => {
        if (mine && isCommitted(mine)) return { result: reservation(mine) }
        if (!isOpen(row)) return { result: { ok: false } }
        if (mine) return { result: reservation(mine) }
        // This person has another sign-up, or this request is someone else's.
        const taken = claims.some((claim) => claim[0] === claimKey || claim[1] === requestKey)
        if (taken || claims.length >= Number(row.maxUses)) return { result: { ok: false } }
        const claim: Claim = [claimKey, requestKey, Math.ceil(Date.now() / 1000) + holdSeconds]
        return {
          result: reservation(claim),
          values: { claims: JSON.stringify([...claims, claim]) },
        }
      },
    )
  }

  /**
   * Turns the held use into a redemption. Grant access only on `ok`. Expiry and
   * revocation are checked again; a commit already made stays `ok`.
   */
  function commit(ctx: Ctx, input: InviteClaim): Promise<{ ok: boolean }> {
    return forSignUp<{ ok: boolean }>(ctx, input, { ok: false }, ({ row, claims, mine }) => {
      if (mine && isCommitted(mine)) return { result: { ok: true } }
      if (!mine || !isOpen(row)) return { result: { ok: false } }
      const next = claims.map((claim): Claim => (claim === mine ? [claim[0], claim[1], 0] : claim))
      return { result: { ok: true }, values: { claims: JSON.stringify(next) } }
    })
  }

  /** Gives back the use of a sign-up that failed. A committed one is never given back. */
  function release(ctx: Ctx, input: InviteClaim): Promise<{ released: boolean }> {
    const kept = { released: false }
    return forSignUp<{ released: boolean }>(ctx, input, kept, ({ claims, mine }) => {
      if (!mine || isCommitted(mine)) return { result: kept }
      const next = claims.filter((claim) => claim !== mine)
      return { result: { released: true }, values: { claims: JSON.stringify(next) } }
    })
  }

  async function view(ctx: Ctx, rows: InviteCodeRow[]): Promise<PeopleInviteCode[]> {
    const actors = await actorsOf(ctx, [...new Set(rows.map((row) => row.createdBy))])
    return rows.map((row) => {
      const claims = claimsOf(ctx, row)
      const maxUses = Number(row.maxUses)
      const used = claims ? claims.filter(isCommitted).length : null
      const status: InviteCodeStatus = row.revokedAt
        ? 'revoked'
        : isExpired(row)
          ? 'expired'
          : used === null
            ? 'unreadable'
            : used >= maxUses
              ? 'used-up'
              : 'active'
      return {
        id: row.id,
        label: row.label ?? null,
        maxUses,
        used,
        held: claims && isOpen(row) ? claims.length - used! : 0,
        remaining: status === 'active' ? Math.max(0, maxUses - claims!.length) : 0,
        status,
        createdBy: actors.get(row.createdBy) ?? { id: row.createdBy, name: null, email: null },
        createdAt: row.createdAt,
        expiresAt: row.expiresAt ?? null,
        revokedAt: row.revokedAt ?? null,
      }
    })
  }

  async function list(
    ctx: Ctx,
    query: { limit?: number; offset?: number },
  ): Promise<PeopleInviteCodes> {
    assertSupported(ctx)
    const [rows, total] = await Promise.all([
      store(ctx).findMany({
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: query.limit ?? DEFAULT_CODE_PAGE,
        offset: query.offset ?? 0,
      }),
      store(ctx).count(),
    ])
    return { inviteCodes: await view(ctx, rows), total }
  }

  async function create(
    ctx: Ctx,
    input: { label?: string; maxUses: number; expiresAt?: string },
    actor: HostUser,
  ): Promise<CreatedInviteCode> {
    assertSupported(ctx)
    const expiresAt = expiryOf(input.expiresAt)
    const code = newCode()
    const row = await store(ctx).create({
      codeHash: await digest(code),
      label: input.label || null,
      maxUses: input.maxUses,
      createdBy: actor.id,
      createdAt: new Date(),
      expiresAt,
      revokedAt: null,
      revokedBy: null,
      claims: '[]',
      version: 1,
    })
    return {
      inviteCode: (await view(ctx, [row]))[0]!,
      code,
      link: inviteLink(signUpUrl, code),
    }
  }

  /** Revoking a revoked code is not an error: `revoked` is false. */
  function revoke(ctx: Ctx, id: string, actor: HostUser): Promise<{ revoked: boolean }> {
    assertSupported(ctx)
    return change<{ revoked: boolean }>(ctx, { field: 'id', value: id }, (row) => {
      if (!row) throw new KitError('NOT_FOUND', 'INVITE_CODE_NOT_FOUND', 'Invite code not found')
      if (row.revokedAt) return { result: { revoked: false } }
      return { result: { revoked: true }, values: { revokedAt: new Date(), revokedBy: actor.id } }
    })
  }

  return { supported, list, create, revoke, reserve, commit, release }
}
