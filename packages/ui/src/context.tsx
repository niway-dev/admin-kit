import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { AdminKitClient } from './client'
import { createTranslator, type Locale, type Translate } from './i18n'

export type AdminKitContextValue = {
  client: AdminKitClient | null
  locale: Locale | (string & {})
  t: Translate
  /** A CSS color for buttons, focus rings and links. */
  accent?: string
}

export const AdminKitContext = createContext<AdminKitContextValue | null>(null)

export type AdminKitProviderProps = {
  client: AdminKitClient
  locale?: Locale
  accent?: string
  children: ReactNode
}

/** Gives the public components their client and language, once, near the root. */
export function AdminKitProvider({
  client,
  locale = 'en',
  accent,
  children,
}: AdminKitProviderProps) {
  const value = useMemo<AdminKitContextValue>(
    () => ({ client, locale, accent, t: createTranslator(locale) }),
    [client, locale, accent],
  )
  return <AdminKitContext.Provider value={value}>{children}</AdminKitContext.Provider>
}

/** The provider's value, or an English-only fallback with no client outside one. */
export function useAdminKit(): AdminKitContextValue {
  const context = useContext(AdminKitContext)
  return useMemo(
    () => context ?? { client: null, locale: 'en', t: createTranslator('en') },
    [context],
  )
}
