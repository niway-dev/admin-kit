// A person's active sessions, and ending them. The host holds the sessions: nothing
// is stored here, and only the fields below ever leave the server.

import {
  type DirectorySession,
  type DirectoryUser,
  type HostAdapter,
  type HostUser,
  KitError,
  type UserDirectoryPort,
} from '@admin-kit/core'
import { SESSION_LIMIT } from './model'

/** One session as the panel receives it: no token, address or user agent. */
export type PeopleSession = Omit<DirectorySession, 'current'> & { current: boolean }

export type PeopleSessions = {
  sessions: PeopleSession[]
  /** There are more live sessions than the ones returned. */
  truncated: boolean
  /** The account asked about is the caller's own. */
  ownAccount: boolean
  /** For how many seconds a cached copy of an ended session may still pass. Zero: none. */
  revocationDelaySeconds: number
}

const unavailable = () =>
  new KitError(
    'BAD_REQUEST',
    'SESSIONS_UNAVAILABLE',
    'This user directory cannot do that with sessions',
  )

/** An error without its message: a host's may quote the token it failed on. */
const errorName = (error: unknown) => (error instanceof Error ? error.name : typeof error)

export function createSessionService<Ctx>({
  host,
  directory,
  lookupUsers,
}: {
  host: HostAdapter<Ctx>
  directory: UserDirectoryPort<Ctx>
  lookupUsers: (ctx: Ctx, ids: readonly string[]) => Promise<{ users: DirectoryUser[] }>
}) {
  async function assertUser(ctx: Ctx, userId: string) {
    const { users } = await lookupUsers(ctx, [userId])
    if (!users.some((user) => user.id === userId)) {
      throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'User not found')
    }
  }

  /**
   * Runs one directory call. Its failure is logged and answered without the
   * host's own text, which the transport or the logger could otherwise repeat.
   */
  async function guarded<T>(ctx: Ctx, what: string, userId: string, call: () => Promise<T>) {
    try {
      return await call()
    } catch (error) {
      host.logger(ctx).error(`admin-kit: could not ${what}`, { userId, error: errorName(error) })
      if (error instanceof KitError) throw error
      throw new KitError('CONFLICT', 'SESSIONS_FAILED', `Could not ${what}. Try again.`)
    }
  }

  async function list(ctx: Ctx, userId: string, actor: HostUser): Promise<PeopleSessions> {
    if (!directory.listUserSessions) throw unavailable()
    await assertUser(ctx, userId)
    const found = await guarded(ctx, 'list the sessions', userId, () =>
      directory.listUserSessions!(ctx, userId, { limit: SESSION_LIMIT }),
    )
    const now = Date.now()
    const live = found.sessions.filter((session) => new Date(session.expiresAt).getTime() > now)
    return {
      // Field by field: whatever else a directory returns stays on the server.
      sessions: live.slice(0, SESSION_LIMIT).map((session) => ({
        id: session.id,
        device: session.device,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        // Only one of the caller's own: a directory may read another identity's request.
        current: userId === actor.id && session.current === true,
      })),
      truncated: found.truncated === true || live.length > SESSION_LIMIT,
      ownAccount: userId === actor.id,
      revocationDelaySeconds: found.revocationDelaySeconds ?? 0,
    }
  }

  /** `revoked` is false when there was nothing left to end, so a repeat is safe. */
  async function revoke(ctx: Ctx, input: { userId: string; sessionId: string }) {
    if (!directory.revokeUserSession) throw unavailable()
    const revoked = await guarded(ctx, 'end the session', input.userId, () =>
      directory.revokeUserSession!(ctx, { userId: input.userId, sessionId: input.sessionId }),
    )
    return { revoked }
  }

  async function revokeAll(ctx: Ctx, userId: string, actor: HostUser) {
    if (!directory.revokeAllUserSessions) throw unavailable()
    await assertUser(ctx, userId)
    await guarded(ctx, 'end the sessions', userId, () =>
      directory.revokeAllUserSessions!(ctx, userId),
    )
    return { userId, ownAccount: userId === actor.id }
  }

  return { list, revoke, revokeAll }
}
