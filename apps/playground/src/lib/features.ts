import { createUseFeature } from '@niway/admin-kit/react'
import type { PlaygroundFeatures } from '../server/auth'

// Typed from the server plugin: only 'new-editor' and 'maintenance-banner' compile.
export const useFeature = createUseFeature<PlaygroundFeatures>()
