// Compile-time uses of `AdminPanel`'s generics; `check-types` is the test.
import type { AdminKitClient } from '@admin-kit/ui'
import type { Dispatch, SetStateAction } from 'react'
import { AdminPanel, type AddonId, type AdminPanelProps, type AdminSection } from './index'

declare const client: AdminKitClient
declare const setSection: Dispatch<SetStateAction<'invites' | AddonId>>
const eq = <T,>(v: T) => v

export const p1 = (
  <AdminPanel
    client={client}
    sections={[{ id: 'invites', title: 'I', render: () => null }]}
    section="invites"
    onSectionChange={(id) =>
      eq<'invites' | 'waitlist' | 'earlyAccess' | 'features' | 'people' | 'banners' | 'feedback'>(
        id,
      )
    }
  />
)

export const p0 = <AdminPanel client={client} section="waitlist" />

export const p2 = (
  <AdminPanel
    client={client}
    sections={[{ id: 'invites', title: 'I', render: () => null }]}
    // @ts-expect-error unknown section
    section="nope"
  />
)

// Without host sections only the add-ons are sections.
export const p3 = (
  // @ts-expect-error unknown section
  <AdminPanel client={client} section="invites" />
)

// The ids come from `sections` alone, so a state setter does not widen them.
export const p4 = (
  <AdminPanel
    client={client}
    sections={[{ id: 'invites', title: 'I', render: () => null }]}
    onSectionChange={setSection}
  />
)

// A list declared apart, and a wide one.
const apart = [{ id: 'invites', title: 'I', badge: 2, render: () => null }] as const
export const a1 = <AdminPanel client={client} sections={apart} section="invites" />

declare const wide: AdminSection[]
export const a2 = (
  <AdminPanel
    client={client}
    sections={wide}
    section="anything"
    onSectionChange={(id) => eq<string>(id)}
  />
)

export const props: AdminPanelProps = { client, sections: wide, section: 'anything' }
export const a3 = <AdminPanel {...props} />
