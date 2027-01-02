import type { ActiveBannerItem, ActiveBanners } from '@admin-kit/banners/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { AdminKitClient } from '../client'
import { useAdminKit } from '../context'
import { BannerView } from '../primitives/banner-view'
import { Button } from '../primitives/button'
import { ThemeRoot } from '../theme'

const STORAGE_KEY = 'admin-kit:banners:dismissed'
const REMEMBERED = 100
/** The longest delay `setTimeout` keeps; anything larger fires at once. */
const MAX_DELAY = 2 ** 31 - 1

const keyOf = (banner: { id: string; revision: number }) => `${banner.id}:${banner.revision}`

/** What this browser has closed. Storage may be blocked or full: then nothing is remembered. */
function readDismissed(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(stored) ? stored.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

function rememberDismissed(key: string): void {
  try {
    const next = [...readDismissed().filter((item) => item !== key), key].slice(-REMEMBERED)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Kept in memory for this page only.
  }
}

/** `given`, or the address bar's path, followed as the app navigates. */
function usePagePath(given: string | undefined): string | null {
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    if (given !== undefined) return
    const read = () => setPath(window.location.pathname)
    read()
    window.addEventListener('popstate', read)
    // Routers move with `pushState`, which only the Navigation API reports.
    const navigation = (window as { navigation?: EventTarget }).navigation
    navigation?.addEventListener('currententrychange', read)
    return () => {
      window.removeEventListener('popstate', read)
      navigation?.removeEventListener('currententrychange', read)
    }
  }, [given])
  return given ?? path
}

type Answer = {
  /** The page and person this answer is for. */
  key: string
  data: ActiveBanners | null
  failed: boolean
  /** The server's time when last checked, to drop banners that have ended. */
  clock: number
  /** Server time minus this device's. */
  skew: number
}

export type BannerSlotProps = {
  /** Defaults to the client of the nearest `AdminKitProvider`. */
  client?: AdminKitClient
  /**
   * The page banners are matched against, usually your router's pathname.
   * Default: the address bar's, followed where the browser reports navigation.
   */
  path?: string
  /**
   * Pass the signed-in user's id (or anything that changes on sign-in and
   * sign-out) so the previous person's banner is dropped at once.
   */
  refreshKey?: string
}

/**
 * Shows the highest-priority announcement for this visitor and page, and
 * follows its schedule. Renders nothing when there is none, or when the backend
 * has no banners add-on.
 */
export function BannerSlot({
  client: clientProp,
  path: pathProp,
  refreshKey = '',
}: BannerSlotProps) {
  const kit = useAdminKit()
  const banners = (clientProp ?? kit.client)?.banners
  const { t } = kit
  const path = usePagePath(pathProp)
  const key = JSON.stringify([refreshKey, path])

  const [answer, setAnswer] = useState<Answer | null>(null)
  const [dismissed, setDismissed] = useState<string[]>([])
  const [dismissing, setDismissing] = useState<string | null>(null)
  const [dismissFailed, setDismissFailed] = useState<string | null>(null)
  /** Only the latest request may answer. */
  const latest = useRef(0)

  const load = useCallback(async () => {
    if (!banners || path === null) return
    const request = ++latest.current
    const failed = () =>
      setAnswer((previous) =>
        previous?.key === key
          ? { ...previous, failed: true }
          : { key, data: null, failed: true, clock: 0, skew: 0 },
      )
    try {
      const result = await banners.active(path)
      if (request !== latest.current) return
      if (result.data) {
        const now = Date.parse(result.data.now)
        setAnswer({ key, data: result.data, failed: false, clock: now, skew: now - Date.now() })
      } else if (result.error.status === 404) {
        setAnswer(null)
      } else {
        failed()
      }
    } catch {
      if (request === latest.current) failed()
    }
  }, [banners, path, key])

  useEffect(() => {
    setDismissed(readDismissed())
    setDismissFailed(null)
    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      latest.current += 1
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [load])

  // Ask again when a banner starts or ends.
  const nextChangeAt = answer?.data?.nextChangeAt
  const skew = answer?.skew ?? 0
  useEffect(() => {
    if (!nextChangeAt) return
    const wait = Date.parse(nextChangeAt) - (Date.now() + skew)
    const timer = setTimeout(
      () => {
        // The ended one goes now, whether or not the server can be reached.
        setAnswer((previous) => previous && { ...previous, clock: Date.now() + skew })
        void load()
      },
      Math.min(Math.max(wait, 250), MAX_DELAY),
    )
    return () => clearTimeout(timer)
  }, [nextChangeAt, skew, load])

  if (!banners || answer?.key !== key) return null

  const { data } = answer
  const banner = data?.banners.find(
    (item) =>
      (!item.endsAt || Date.parse(item.endsAt) > answer.clock) &&
      // A signed-in person's dismissals live on the server, not in this browser.
      (data.signedIn || !dismissed.includes(keyOf(item))),
  )
  if (!banner && !answer.failed) return null

  async function dismiss(item: ActiveBannerItem, signedIn: boolean) {
    const dismissedKey = keyOf(item)
    setDismissFailed(null)
    if (!signedIn) {
      rememberDismissed(dismissedKey)
      setDismissed((previous) => [...previous, dismissedKey])
      return
    }
    if (!banners) return
    setDismissing(dismissedKey)
    try {
      const result = await banners.dismiss(item.id, item.revision)
      if (result.error) setDismissFailed(dismissedKey)
      else {
        setAnswer((previous) =>
          previous?.data
            ? {
                ...previous,
                data: {
                  ...previous.data,
                  banners: previous.data.banners.filter((other) => keyOf(other) !== dismissedKey),
                },
              }
            : previous,
        )
        void load()
      }
    } catch {
      setDismissFailed(dismissedKey)
    } finally {
      setDismissing(null)
    }
  }

  return (
    <ThemeRoot accent={kit.accent} theme={kit.theme}>
      {banner ? (
        <BannerView
          key={keyOf(banner)}
          title={banner.title}
          body={banner.body}
          cta={banner.cta}
          tone={banner.tone}
          dismissing={dismissing === keyOf(banner)}
          error={dismissFailed === keyOf(banner) ? t('banners.dismissFailed') : undefined}
          onDismiss={() => void dismiss(banner, data!.signedIn)}
        />
      ) : (
        <div role="alert">
          {t('banners.loadFailed')}{' '}
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
    </ThemeRoot>
  )
}
