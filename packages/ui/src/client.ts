import type { EarlyAccessApi } from '@admin-kit/early-access/client'
import type { WaitlistApi } from '@admin-kit/waitlist/client'

export type { EarlyAccessApi }

/**
 * The typed client the components talk to. A key is present when the matching
 * add-on is installed in the backend; `createAdminKitClient` builds one.
 */
export type AdminKitClient = {
  waitlist?: WaitlistApi
  earlyAccess?: EarlyAccessApi
}
