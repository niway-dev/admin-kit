import type { ApiResult } from '@admin-kit/core/client'
import type { WaitlistApi } from '@admin-kit/waitlist/client'

/**
 * What the early-access add-on's browser client must offer for
 * `<EarlyAccessButton />`. The add-on itself lands in NIW2-248; this is the
 * contract the button is written against, so that work can implement it.
 */
export type EarlyAccessApi = {
  /** The signed-in user's state for `feature`; `none` before any request. */
  status(
    feature: string,
  ): Promise<ApiResult<{ status: 'none' | 'pending' | 'approved' | 'rejected' }>>
  /** Asks for access to `feature` on behalf of the signed-in user. */
  request(feature: string): Promise<ApiResult<{ status: 'pending' | 'approved' | 'rejected' }>>
}

/**
 * The typed client the components talk to. A key is present when the matching
 * add-on is installed in the backend; `createAdminKitClient` builds one.
 */
export type AdminKitClient = {
  waitlist?: WaitlistApi
  earlyAccess?: EarlyAccessApi
}
