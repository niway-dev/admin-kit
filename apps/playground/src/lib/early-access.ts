import { createUseEarlyAccess } from '@niway/admin-kit/react'
import type { PlaygroundEarlyAccess } from '../server/auth'

// Typed from the server plugin: only 'cloud-beta', 'alpha' and 'ai-assist' compile.
export const useEarlyAccess = createUseEarlyAccess<PlaygroundEarlyAccess>()
