import { createUseEarlyAccess } from '@niway/admin-kit/react'
import type { PlaygroundEarlyAccess } from '../server/auth'

// Typed from the server plugin: only 'cloud-beta' and 'alpha' compile.
export const useEarlyAccess = createUseEarlyAccess<PlaygroundEarlyAccess>()
