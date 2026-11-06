import { createAdminKitClient } from '@niway/admin-kit/client'

// The client the admin panel and the public components talk through.
// Same origin as the app, so no baseURL: requests go to /api/auth/*.
export const adminClient = createAdminKitClient()
