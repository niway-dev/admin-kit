import { createBannersApi } from '@admin-kit/banners/client'
import { createHttpClient, type HttpClientOptions } from '@admin-kit/core/client'
import { createEarlyAccessApi } from '@admin-kit/early-access/client'
import { createFeaturesApi } from '@admin-kit/features/client'
import { createFeedbackClient } from '@admin-kit/feedback/client'
import { createPeopleClient } from '@admin-kit/people/client'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import type { AdminKitClient } from '@admin-kit/ui'

export type {
  AdminKitClient,
  BannersApi,
  EarlyAccessApi,
  FeaturesApi,
  FeedbackApi,
  PeopleApi,
} from '@admin-kit/ui'

/**
 * The typed client the panel and the public components talk to. It reaches the
 * backend through the same HTTP routes the Better Auth plugins mount.
 *
 *   const client = createAdminKitClient()                  // same origin, /api/auth
 *   const client = createAdminKitClient({ baseURL: 'https://api.example.com' })
 *
 * Every add-on client is always present: the panel and the public components
 * ask the backend whether the add-on is installed and show themselves only if
 * it answers.
 */
export function createAdminKitClient(options: HttpClientOptions = {}): AdminKitClient {
  const http = createHttpClient(options)
  return {
    waitlist: createWaitlistApi(http),
    earlyAccess: createEarlyAccessApi(http),
    features: createFeaturesApi(http),
    people: createPeopleClient(http),
    banners: createBannersApi(http),
    feedback: createFeedbackClient(http),
  }
}
