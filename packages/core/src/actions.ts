import type { EntryHookContext } from './hooks'

/**
 * A named admin action declared in the backend. The panel renders each one as a
 * button, with no UI code. `handler` runs once per selected entry; `bulk`
 * allows the button on a multi-selection too.
 */
export type AdminAction<Entry> = {
  id: string
  label: string
  bulk?: boolean
  handler: (entry: Entry, ctx: EntryHookContext) => void | Promise<void>
}

/** What the panel receives: the declaration without the handler. */
export type ActionDescriptor = { id: string; label: string; bulk: boolean }

export function describeActions(actions: readonly AdminAction<never>[]): ActionDescriptor[] {
  return actions.map((action) => ({
    id: action.id,
    label: action.label,
    bulk: action.bulk === true,
  }))
}

export function assertValidActions(actions: readonly AdminAction<never>[]) {
  const seen = new Set<string>()
  for (const action of actions) {
    if (!/^[a-z][a-z0-9-]*$/.test(action.id)) {
      throw new Error(`action id "${action.id}" must be kebab-case (a-z, 0-9, -)`)
    }
    if (seen.has(action.id)) throw new Error(`duplicate action id "${action.id}"`)
    seen.add(action.id)
  }
}
