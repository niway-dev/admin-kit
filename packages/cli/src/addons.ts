import type { ImportSpec } from './edits'

/** What the CLI needs to know to install and check one add-on. */
export type Addon = {
  id: string
  label: string
  server: ImportSpec
  client: ImportSpec
  /** The Better Auth schema key of the add-on's model. */
  model: string
  /** The model's base columns, as the add-on's schema declares them. */
  columns: string[]
  /** An admin-only endpoint, under the Better Auth base path, that `doctor --url` probes. */
  adminEndpoint: string
  /** The usage snippet printed after `add`, for add-ons that have no example file. */
  usage?: string
}

export const ADDONS: Record<string, Addon> = {
  waitlist: {
    id: 'waitlist',
    label: 'Waitlist',
    server: { from: '@niway/admin-kit/waitlist', name: 'waitlist' },
    client: { from: '@niway/admin-kit/client', name: 'waitlistClient' },
    model: 'waitlistEntry',
    columns: [
      'id',
      'email',
      'source',
      'locale',
      'status',
      'position',
      'userId',
      'createdAt',
      'decidedAt',
    ],
    adminEndpoint: '/waitlist/stats',
  },
  'early-access': {
    id: 'early-access',
    label: 'Early access',
    server: { from: '@niway/admin-kit/early-access', name: 'earlyAccess' },
    client: { from: '@niway/admin-kit/client', name: 'earlyAccessClient' },
    model: 'earlyAccess',
    columns: ['id', 'userId', 'feature', 'status', 'note', 'requestKey', 'createdAt', 'decidedAt'],
    adminEndpoint: '/early-access/stats',
    usage: `import { AdminKitProvider, EarlyAccessButton } from '@niway/admin-kit/react'

<AdminKitProvider client={adminClient}>
  <EarlyAccessButton feature="new-editor" />
</AdminKitProvider>`,
  },
}

export const ADDON_IDS = Object.keys(ADDONS)
