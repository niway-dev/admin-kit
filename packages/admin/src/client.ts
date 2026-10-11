import { createHttpClient, type HttpClientOptions } from '@admin-kit/core/client'
import { createEarlyAccessApi } from '@admin-kit/early-access/client'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import type { AdminKitClient } from '@admin-kit/ui'

export type { AdminKitClient, EarlyAccessApi } from '@admin-kit/ui'

/**
 * The typed client the panel and the public components talk to. It reaches the
 * backend through the same HTTP routes the Better Auth plugins mount.
 *
 *   const client = createAdminKitClient()                  // same origin, /api/auth
 *   const client = createAdminKitClient({ baseURL: 'https://api.example.com' })
 *
 * Both add-on clients are always present: the panel and the public components
 * ask the backend whether the add-on is installed and show themselves only if
 * it answers.
 */
export function createAdminKitClient(options: HttpClientOptions = {}): AdminKitClient {
  const http = createHttpClient(options)
  return { waitlist: createWaitlistApi(http), earlyAccess: createEarlyAccessApi(http) }
}
