/**
 * The request lifecycle every kit subsystem shares:
 *
 *   pending → approved | rejected,   approved → completed
 *
 * `completed` means the person did the thing the approval was for (for the
 * waitlist: signed up). Nothing leaves `rejected` or `completed`.
 */
export const ENTRY_STATUSES = ['pending', 'approved', 'rejected', 'completed'] as const
export type EntryStatus = (typeof ENTRY_STATUSES)[number]

export const TRANSITIONS = {
  approve: { from: ['pending'], to: 'approved' },
  reject: { from: ['pending'], to: 'rejected' },
  complete: { from: ['approved'], to: 'completed' },
} as const satisfies Record<string, { from: readonly EntryStatus[]; to: EntryStatus }>

export type Transition = keyof typeof TRANSITIONS

export function canTransition(status: EntryStatus, transition: Transition): boolean {
  return (TRANSITIONS[transition].from as readonly EntryStatus[]).includes(status)
}
