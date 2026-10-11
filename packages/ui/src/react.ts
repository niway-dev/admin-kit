import { createContext } from 'react'

export type AdminKitContextValue = { apiBase: string }

// Bindings for the kit's React components. The provider and hooks land with
// the design system (NIW2-249).
export const AdminKitContext = createContext<AdminKitContextValue | null>(null)
export const reactScaffold = { package: '@admin-kit/ui/react', status: 'scaffold' } as const
