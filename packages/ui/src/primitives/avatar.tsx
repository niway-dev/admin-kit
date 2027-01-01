import * as stylex from '@stylexjs/stylex'
import { useState } from 'react'
import { color, font, radius, typeScale, weight } from '../tokens.stylex'
import { safeUrl } from '../url'

const styles = stylex.create({
  base: {
    boxSizing: 'border-box',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.borderSubtle,
    borderRadius: radius.pill,
    backgroundColor: color.surfaceSecondary,
    color: color.textSecondary,
    fontFamily: font.core,
    fontWeight: weight.medium,
    lineHeight: 1,
    userSelect: 'none',
  },
  sm: { width: 24, height: 24, fontSize: typeScale.microSize },
  md: { width: 36, height: 36, fontSize: typeScale.captionSize },
  lg: { width: 48, height: 48, fontSize: typeScale.title3Size },
  image: { display: 'block', width: '100%', height: '100%', objectFit: 'cover' },
})

/** @experimental */
export type AvatarProps = {
  name?: string | null
  email?: string | null
  /** An http(s) or relative image URL. The initials show when it is unsafe or fails. */
  src?: string | null
  size?: 'sm' | 'md' | 'lg'
  /**
   * The accessible name, for an avatar that stands alone. Without it the avatar
   * is decorative and hidden from screen readers, as next to a name.
   */
  label?: string
}

const first = (word: string | undefined) => Array.from(word ?? '')[0] ?? ''

function initials(name?: string | null, email?: string | null): string {
  const words = name?.trim().split(/\s+/).filter(Boolean) ?? []
  const letters =
    words.length > 0
      ? first(words[0]) + (words.length > 1 ? first(words.at(-1)) : '')
      : first(email?.trim())
  return letters.toUpperCase() || '?'
}

/**
 * A person or account in a circle: their picture, or one or two initials.
 *
 * @experimental
 */
export function Avatar({ name, email, src, size = 'md', label }: AvatarProps) {
  const safe = safeUrl(src ?? undefined)
  // Keyed by URL, so a new `src` is tried again.
  const [failed, setFailed] = useState<string>()
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...stylex.props(styles.base, styles[size])}
    >
      {safe && failed !== safe ? (
        <img src={safe} alt="" onError={() => setFailed(safe)} {...stylex.props(styles.image)} />
      ) : (
        initials(name, email)
      )}
    </span>
  )
}
