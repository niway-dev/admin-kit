import type { HostUser, Logger } from './host'

export type HookContext = {
  /** The HTTP request that caused the transition; null when the host gave none. */
  request: Request | null
  logger: Logger
}

type Hook<Payload> = (payload: Payload, ctx: HookContext) => void | Promise<void>

/** Typed lifecycle hooks of a request-style model. `Entry` is the stored row. */
export type LifecycleHooks<Entry> = {
  onJoin?: Hook<{ entry: Entry }>
  onApprove?: Hook<{ entry: Entry; actor: HostUser | null }>
  onReject?: Hook<{ entry: Entry; actor: HostUser | null }>
  /** `user` is the account that was created with the entry's email. */
  onComplete?: Hook<{ entry: Entry; user: HostUser }>
}

/**
 * Runs a hook after its transition was committed. A failing hook is logged and
 * never rolls the transition back: the state change already happened, and the
 * hook must not be able to fire a second time for it.
 */
export async function fireHook<Payload>(
  name: string,
  hook: Hook<Payload> | undefined,
  payload: Payload,
  ctx: HookContext,
): Promise<void> {
  if (!hook) return
  try {
    await hook(payload, ctx)
  } catch (error) {
    ctx.logger.error(`admin-kit: ${name} hook failed`, error)
  }
}
