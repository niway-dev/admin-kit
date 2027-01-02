import type { ModelDefinition } from '@admin-kit/core'
import * as z from 'zod'

/** The version of the `/banners/*` response contract. */
export const BANNERS_CONTRACT_VERSION = 1

export const BANNER_MODEL = 'banner'
export const DISMISSAL_MODEL = 'bannerDismissal'

export const BANNER_TONES = ['info', 'success', 'warning', 'critical'] as const
export type BannerTone = (typeof BANNER_TONES)[number]

/** Who sees a banner. `segment` needs People with `tags: true`. */
export const BANNER_AUDIENCES = ['everyone', 'signed-in', 'signed-out', 'segment'] as const
export type BannerAudience = (typeof BANNER_AUDIENCES)[number]

export const MAX_TITLE_LENGTH = 120
export const MAX_BODY_LENGTH = 500
export const MAX_CTA_LABEL_LENGTH = 60
export const MAX_URL_LENGTH = 2000
export const MAX_PATHS = 20
export const MAX_PATH_LENGTH = 200
export const MAX_PRIORITY = 100
/** Banners that are not archived. */
export const MAX_BANNERS = 200
/** Published banners that have not ended: what one `/banners/active` request reads. */
export const MAX_PUBLISHED = 50

/** What the operator writes. Stored twice: the draft, and the copy people see. */
export type BannerContent = {
  title: string
  /** Plain text. */
  body: string
  cta: { label: string; href: string } | null
  tone: BannerTone
  /** 0 to 100; the higher one shows first. */
  priority: number
  /** Path prefixes. None means every page. */
  paths: string[]
  audience: BannerAudience
  /** Set only when `audience` is `segment`. */
  segmentId: string | null
  /** ISO instant the banner starts showing; `null` is as soon as it is published. */
  startsAt: string | null
  /** ISO instant it stops showing (exclusive); `null` is until withdrawn. */
  endsAt: string | null
}

export type BannerState = 'draft' | 'published' | 'withdrawn' | 'archived'

/** What the panel shows: the state, and for a published banner where its window stands. */
export type BannerStatus = 'draft' | 'scheduled' | 'live' | 'ended' | 'withdrawn' | 'archived'

export type BannerRow = {
  id: string
  state: BannerState
  /** `BannerContent` as JSON. */
  draft: string
  /** `BannerContent` as JSON: what people see. Null before the first publication. */
  published: string | null
  /** The number of the publication in force; 0 before the first. */
  revision: number
  /** Bumped by every write, so two operators cannot overwrite each other. */
  version: number
  /** When the published copy stops showing; far in the future when it has no end. */
  liveUntil: Date | null
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
  createdBy: string | null
  updatedBy: string | null
}

export type DismissalRow = {
  id: string
  /** `<bannerId>:<revision>:<userId>`: one dismissal per publication and person. */
  dismissalKey: string
  bannerId: string
  userId: string
  createdAt: Date
}

const text = { type: 'string' as const, required: true, input: false }
const optionalText = { type: 'string' as const, required: false, input: false }
const createdAt = {
  type: 'date' as const,
  required: true,
  input: false,
  defaultValue: () => new Date(),
}

export function buildModels(): ModelDefinition[] {
  return [
    {
      key: BANNER_MODEL,
      defaultName: BANNER_MODEL,
      fields: {
        state: { ...text, index: true },
        draft: text,
        published: optionalText,
        revision: { type: 'number', required: true, input: false },
        version: { type: 'number', required: true, input: false },
        liveUntil: { type: 'date', required: false, input: false },
        publishedAt: { type: 'date', required: false, input: false },
        createdAt: { ...createdAt, index: true },
        updatedAt: createdAt,
        createdBy: optionalText,
        updatedBy: optionalText,
      },
      indexes: [{ fields: ['state', 'liveUntil'] }],
    },
    {
      key: DISMISSAL_MODEL,
      defaultName: DISMISSAL_MODEL,
      fields: {
        dismissalKey: { ...text, unique: true },
        bannerId: {
          ...text,
          index: true,
          references: { model: BANNER_MODEL, field: 'id', onDelete: 'cascade' },
        },
        userId: {
          ...text,
          index: true,
          references: { model: 'user', field: 'id', onDelete: 'cascade' },
        },
        createdAt,
      },
    },
  ]
}

const ORIGIN = 'https://banner.invalid'
// Whitespace and control characters: browsers drop some of them before parsing.
const UNSAFE = /[\s\p{Cc}\p{Cf}\\]/u

/**
 * Whether a link may go on a banner: a path on the same origin (`/editor`) or a
 * full `https://` URL without credentials. Protocol-relative (`//host`), other
 * schemes and anything a browser would rewrite before following are refused.
 */
export function isAllowedBannerLink(value: string): boolean {
  if (!value || value.length > MAX_URL_LENGTH || UNSAFE.test(value)) return false
  const local = value.startsWith('/')
  if (local ? value.startsWith('//') : !/^https:\/\/[^/?#]/i.test(value)) return false
  try {
    const url = local ? new URL(value, ORIGIN) : new URL(value)
    if (local) return url.origin === ORIGIN
    return url.protocol === 'https:' && url.hostname !== '' && !url.username && !url.password
  } catch {
    return false
  }
}

/** A pathname as a browser writes it, without query, hash or trailing slash; null if unusable. */
export function normalizePath(value: string): string | null {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return null
  try {
    const { pathname } = new URL(value, ORIGIN)
    return pathname.replace(/\/+$/, '') || '/'
  } catch {
    return null
  }
}

/** `/editor` covers `/editor` and `/editor/x`, not `/editorial`. No prefix covers every page. */
export function coversPath(prefixes: readonly string[], path: string): boolean {
  if (prefixes.length === 0) return true
  return prefixes.some(
    (prefix) => prefix === '/' || path === prefix || path.startsWith(`${prefix}/`),
  )
}

const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString())

const pathPrefix = z
  .string()
  .trim()
  .max(MAX_PATH_LENGTH)
  .refine((value) => normalizePath(value) !== null, 'A path starts with one "/"')
  .transform((value) => normalizePath(value)!)

/** What a banner may say, checked when it is written and again when it is read back. */
export const bannerContentSchema = z
  .object({
    title: z.string().trim().min(1).max(MAX_TITLE_LENGTH),
    body: z.string().trim().min(1).max(MAX_BODY_LENGTH),
    cta: z
      .object({
        label: z.string().trim().min(1).max(MAX_CTA_LABEL_LENGTH),
        href: z
          .string()
          .refine(isAllowedBannerLink, 'Use a path starting with "/" or an https:// URL'),
      })
      .nullable()
      .default(null),
    tone: z.enum(BANNER_TONES).default('info'),
    priority: z.number().int().min(0).max(MAX_PRIORITY).default(0),
    paths: z.array(pathPrefix).max(MAX_PATHS).default([]),
    audience: z.enum(BANNER_AUDIENCES).default('everyone'),
    segmentId: z.string().min(1).max(255).nullable().default(null),
    startsAt: instant.nullable().default(null),
    endsAt: instant.nullable().default(null),
  })
  .refine((content) => content.audience !== 'segment' || content.segmentId !== null, {
    message: 'Choose a segment',
    path: ['segmentId'],
  })
  .refine(
    ({ startsAt, endsAt }) => !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt),
    { message: 'The end must be after the start', path: ['endsAt'] },
  )
  .transform((content) => ({
    ...content,
    segmentId: content.audience === 'segment' ? content.segmentId : null,
  }))
