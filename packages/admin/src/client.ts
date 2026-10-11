import { createHttpClient, type HttpClientOptions } from '@admin-kit/core/client'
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
 * The waitlist is always present: the panel asks the backend whether it is
 * installed and shows the section only if it answers. The early-access client
 * joins in with that add-on (NIW2-248).
 */
export function createAdminKitClient(options: HttpClientOptions = {}): AdminKitClient {
  const http = createHttpClient(options)
  return { waitlist: createWaitlistApi(http) }
}
