import type { BannersApi } from '@admin-kit/banners/client'
import type { EarlyAccessApi } from '@admin-kit/early-access/client'
import type { FeaturesApi } from '@admin-kit/features/client'
import type { PeopleApi } from '@admin-kit/people/client'
import type { WaitlistApi } from '@admin-kit/waitlist/client'

export type { BannersApi, EarlyAccessApi, FeaturesApi, PeopleApi }

/**
 * The typed client the components talk to. A key is present when the matching
 * add-on is installed in the backend; `createAdminKitClient` builds one.
 */
export type AdminKitClient = {
  waitlist?: WaitlistApi
  earlyAccess?: EarlyAccessApi
  features?: FeaturesApi
  people?: PeopleApi
  banners?: BannersApi
}
