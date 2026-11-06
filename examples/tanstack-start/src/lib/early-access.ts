import { createUseEarlyAccess } from '@niway/admin-kit/react'
// Import the type only: the server module must never reach the client bundle.
import type { earlyAccessPlugin } from '../server/auth.server'

// Typed from the server plugin: only 'cloud-beta' and 'alpha' compile.
export const useEarlyAccess = createUseEarlyAccess<typeof earlyAccessPlugin>()
