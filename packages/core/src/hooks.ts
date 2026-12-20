import type { HostUser, Logger, RecordStore } from './host'
import type { EmailMessage, EmailPort } from './ports'

export type HookContext = {
  /** The HTTP request that caused the transition; null when the host gave none. */
  request: Request | null
  logger: Logger
  /**
   * The add-on's email provider (`email` option), or undefined without one.
   * In a lifecycle hook a message without `idempotencyKey` gets one from
   * `event.id`: `<event.id>` for the first message, `<event.id>:2` for the
   * second, and so on, so an operator retry sends nothing twice through a
   * provider that honours the key (Resend).
   *
   * @experimental
   */
  email?: EmailPort
}

/**
 * Identifies one hook invocation for idempotency. `id` is the same on the
 * first run and on every operator retry of it, and different for the next
 * occurrence of the same hook on the same entry (an early-access entry can be
 * approved, revoked and granted again). Pass it as the idempotency key of the
 * upstream call (an email provider's `Idempotency-Key`, a queue message id).
 */
export type HookEvent = {
  /** `<addon>:<entryId>:<hook>:<occurredAt ms>`. */
  id: string
  /** The hook name, e.g. `onApprove`. */
  hook: string
  /** 1 on the transition itself; 2, 3, ... on operator retries. */
  attempt: number
  /** True when an operator retried the hook from the panel or the API. */
  isRetry: boolean
}

/**
 * The context of a hook or admin action that runs for one stored entry.
 * `patch` writes declared `additionalFields` (typically `input: false` state
 * such as `inviteSentAt`) back to that entry through the host's store. It
 * refuses the kit's own columns and unknown names, and validates each value.
 * `event` is set for lifecycle hooks, not for admin actions.
 */
export type EntryHookContext = HookContext & {
  patch: (values: Record<string, unknown>) => Promise<void>
  event?: HookEvent
}

type Hook<Payload> = (payload: Payload, ctx: EntryHookContext) => void | Promise<void>

/** Typed lifecycle hooks of a request-style model. `Entry` is the stored row. */
export type LifecycleHooks<Entry> = {
  onJoin?: Hook<{ entry: Entry }>
  onApprove?: Hook<{ entry: Entry; actor: HostUser | null }>
  onReject?: Hook<{ entry: Entry; actor: HostUser | null }>
  /** `user` is the account that was created with the entry's email. */
  onComplete?: Hook<{ entry: Entry; user: HostUser }>
}

/** What a hook run produced. A failing hook never throws out of the kit. */
export type HookOutcome = { ok: true } | { ok: false; error: string }

const MAX_HOOK_ERROR = 500

/** A one-line, bounded error message: no stack trace, safe to store and show. */
export function sanitizeHookError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const line = message.replace(/\s+/g, ' ').trim() || 'Hook failed'
  return line.length > MAX_HOOK_ERROR ? `${line.slice(0, MAX_HOOK_ERROR - 1)}…` : line
}

/**
 * Runs a hook after its transition was committed. A failing hook is logged and
 * never rolls the transition back: the state change already happened. Returns
 * null when no hook is registered, so the caller records nothing.
 */
export async function fireHook<Payload, C extends HookContext = HookContext>(
  name: string,
  hook: ((payload: Payload, ctx: C) => void | Promise<void>) | undefined,
  payload: Payload,
  ctx: C,
): Promise<HookOutcome | null> {
  if (!hook) return null
  try {
    await hook(payload, ctx)
    return { ok: true }
  } catch (error) {
    ctx.logger.error(`admin-kit: ${name} hook failed`, error)
    return { ok: false, error: sanitizeHookError(error) }
  }
}

/**
 * The latest hook run of an entry, stored on the entry itself so the panel can
 * badge and filter failures without another table. It is the latest state
 * only: a later hook on the same entry replaces it.
 */
export type HookState = {
  lastHookName: string | null
  /** `running` while an operator retry holds the claim. */
  lastHookStatus: 'ok' | 'failed' | 'running' | null
  lastHookError: string | null
  lastHookAt: Date | null
  /** Runs of `lastHookName` for this occurrence: 1 after the transition, +1 per retry. */
  lastHookAttempts: number
}

export const HOOK_STATE_FIELDS = [
  'lastHookName',
  'lastHookStatus',
  'lastHookError',
  'lastHookAt',
  'lastHookAttempts',
] as const satisfies readonly (keyof HookState)[]

/** The values a freshly created entry starts with. */
export const EMPTY_HOOK_STATE: HookState = {
  lastHookName: null,
  lastHookStatus: null,
  lastHookError: null,
  lastHookAt: null,
  lastHookAttempts: 0,
}

/** The schema columns of `HookState`, in Better Auth's field form. Server-only. */
export const hookStateSchema = {
  lastHookName: { type: 'string' as const, required: false, input: false },
  lastHookStatus: { type: 'string' as const, required: false, input: false, index: true },
  lastHookError: { type: 'string' as const, required: false, input: false },
  lastHookAt: { type: 'date' as const, required: false, input: false },
  lastHookAttempts: {
    type: 'number' as const,
    required: true,
    input: false,
    defaultValue: 0,
  },
}

/** A retry claim older than this is treated as abandoned (the process died mid-hook). */
export const RETRY_CLAIM_TTL_MS = 10 * 60_000

/** Why the latest hook of an entry cannot be retried now, or null when it can. */
export function retryBlocker(state: HookState, now = new Date()): string | null {
  if (state.lastHookStatus === 'failed') return null
  if (state.lastHookStatus === 'running') {
    const since = state.lastHookAt ? now.getTime() - new Date(state.lastHookAt).getTime() : 0
    return since > RETRY_CLAIM_TTL_MS ? null : 'Another retry is running'
  }
  return 'No failed hook to retry'
}

/**
 * Claims the retry of an entry's latest hook: a compare-and-set that moves it
 * to `running`, so a second operator, even one who reads the entry while the
 * first retry's hook is still running, is refused. Returns the attempt
 * number, or null when someone else claimed it first. `runEntryHook` then
 * writes the final `ok` or `failed`.
 */
export async function claimHookRetry(
  store: RecordStore<unknown>,
  entryId: string,
  state: HookState,
): Promise<number | null> {
  const attempt = state.lastHookAttempts + 1
  const changed = await store.updateWhere(
    [
      { field: 'id', value: entryId },
      { field: 'lastHookStatus', value: state.lastHookStatus },
      { field: 'lastHookAttempts', value: state.lastHookAttempts },
    ],
    { lastHookStatus: 'running', lastHookAttempts: attempt, lastHookAt: new Date() },
  )
  return changed === 1 ? attempt : null
}

/**
 * Clears a failed hook that can no longer be retried because the entry moved
 * to a status the hook did not announce (an approval whose invite failed, then
 * revoked). Called after a transition that ran no hook of its own; otherwise
 * the panel would badge a failure nobody can act on.
 */
export async function dropUnretryableFailure(
  store: RecordStore<unknown>,
  entry: { id: string; status: string } & HookState,
  retryableIn: Readonly<Record<string, readonly string[]>>,
): Promise<boolean> {
  if (entry.lastHookStatus !== 'failed' || !entry.lastHookName) return false
  if (retryableIn[entry.lastHookName]?.includes(entry.status)) return false
  const changed = await store.updateWhere(
    [
      { field: 'id', value: entry.id },
      { field: 'lastHookStatus', value: 'failed' },
    ],
    { ...EMPTY_HOOK_STATE },
  )
  return changed === 1
}

export function hookEventId(
  addon: string,
  entryId: string,
  hook: string,
  occurredAt: Date | string,
) {
  return `${addon}:${entryId}:${hook}:${new Date(occurredAt).getTime()}`
}

/**
 * Runs one lifecycle hook of an entry and records its outcome on the entry.
 * `occurredAt` is the time of the transition the hook announces (`createdAt`
 * for a join or request, `decidedAt` for a decision): it makes `event.id`
 * stable across retries and distinct per occurrence. Recording failures are
 * logged and never fail the caller.
 */
export async function runEntryHook<Payload>(args: {
  addon: string
  name: string
  hook: Hook<Payload> | undefined
  payload: Payload
  entryId: string
  occurredAt: Date | string
  ctx: EntryHookContext
  store: RecordStore<unknown>
  attempt?: number
  /**
   * False keeps the stored state when the hook succeeds, so a success does not
   * hide a failure of an earlier hook in the same call (an auto-approved
   * request fires `onRequest`, then `onApprove`). A failure is always recorded.
   */
  recordSuccess?: boolean
}): Promise<HookOutcome | null> {
  const attempt = args.attempt ?? 1
  const event: HookEvent = {
    id: hookEventId(args.addon, args.entryId, args.name, args.occurredAt),
    hook: args.name,
    attempt,
    isRetry: attempt > 1,
  }
  const email = args.ctx.email ? idempotentEmail(args.ctx.email, event.id) : undefined
  const outcome = await fireHook(args.name, args.hook, args.payload, {
    ...args.ctx,
    event,
    ...(email ? { email } : {}),
  })
  if (!outcome) return null
  if (outcome.ok && args.recordSuccess === false) return outcome
  try {
    await args.store.updateWhere([{ field: 'id', value: args.entryId }], {
      lastHookName: args.name,
      lastHookStatus: outcome.ok ? 'ok' : 'failed',
      lastHookError: outcome.ok ? null : outcome.error,
      lastHookAt: new Date(),
      lastHookAttempts: attempt,
    })
  } catch (error) {
    args.ctx.logger.warn(`admin-kit: could not record the outcome of ${args.name}`, error)
  }
  return outcome
}

/**
 * The provider with a default idempotency key per message of one hook run:
 * `<eventId>`, then `<eventId>:2`, ... A hook sends its messages in the same
 * order on a retry, so each one maps to the same key again.
 */
export function idempotentEmail(port: EmailPort, eventId: string): EmailPort {
  let sent = 0
  return {
    id: port.id,
    send(message: EmailMessage) {
      sent += 1
      const key = sent === 1 ? eventId : `${eventId}:${sent}`
      return port.send(message.idempotencyKey ? message : { ...message, idempotencyKey: key })
    },
  }
}
