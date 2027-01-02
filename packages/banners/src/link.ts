// No imports: the panel and the slot apply the server's link rule in the browser.

export const MAX_URL_LENGTH = 2000

/** Where a relative path is resolved, to tell whether it leaves the origin. */
export const ORIGIN = 'https://banner.invalid'
// Whitespace and control characters: browsers drop some of them before parsing.
export const UNSAFE = /[\s\p{Cc}\p{Cf}\\]/u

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
