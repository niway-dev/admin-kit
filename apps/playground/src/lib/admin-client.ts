import { createAdminKitClient } from '@niway/admin-kit/client'

// Same origin as the app, so no baseURL: requests go to /api/auth/*.
export const adminClient = createAdminKitClient()
