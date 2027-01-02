import type { AdminOperation, ApiResult, HttpClient } from '@admin-kit/core/client'
import type { BannerAudience, BannerContent, BannerTone } from './model'
import type { ActiveBanner, ListedBanner } from './service'

export type { BannerAudience, BannerContent, BannerState, BannerStatus, BannerTone } from './model'

/** A value as it arrives over HTTP: every date is an ISO string. */
type Wire<T> = T extends Date ? string : T extends object ? { [K in keyof T]: Wire<T[K]> } : T

export type Banner = Wire<ListedBanner>
export type ActiveBannerItem = ActiveBanner

export type ActiveBanners = {
  banners: ActiveBannerItem[]
  /** The server's clock, so a wrong device clock does not move a boundary. */
  now: string
  /** When this answer next changes by itself, or null. */
  nextChangeAt: string | null
  /** Whether a dismissal can be saved to the account. */
  signedIn: boolean
}

export type BannersConfig = {
  contractVersion: number
  models: Record<string, string>
  tones: BannerTone[]
  audiences: BannerAudience[]
  segmentsAvailable: boolean
  /** What this admin may do; absent when the server has no `permissions`. */
  operations?: AdminOperation[]
}

export type BannersApi = ReturnType<typeof createBannersApi>

export function createBannersApi(http: HttpClient) {
  type Target = { id: string; version: number }
  const act = (path: string, body: unknown): Promise<ApiResult<Banner>> => http.post(path, body)
  return {
    active: (path: string) => http.get<ActiveBanners>('/banners/active', { path }),
    dismiss: (id: string, revision: number) =>
      http.post<{ dismissed: boolean }>('/banners/dismiss', { id, revision }),
    config: () => http.get<BannersConfig>('/banners/config'),
    list: () => http.get<{ banners: Banner[]; now: string }>('/banners/list'),
    create: (content: BannerContent) => act('/banners/create', { content }),
    update: ({ id, version }: Target, content: BannerContent) =>
      act('/banners/update', { id, version, content }),
    publish: ({ id, version }: Target) => act('/banners/publish', { id, version }),
    withdraw: ({ id, version }: Target) => act('/banners/withdraw', { id, version }),
    archive: ({ id, version }: Target) => act('/banners/archive', { id, version }),
  }
}
