// Whitespace, C0/C1 control characters and invisible separators. Browsers strip
// some of these (tab, newline) from inside a URL before parsing it, which is
// how `java\tscript:` becomes `javascript:`. Rejecting them outright is simpler
// and safer than normalizing.
function hasUnsafeChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    if (
      code <= 0x20 ||
      (code >= 0x7f && code <= 0xa0) ||
      code === 0x1680 ||
      code === 0x180e ||
      (code >= 0x2000 && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202f) ||
      (code >= 0x205f && code <= 0x2064) ||
      code === 0x3000 ||
      code === 0xfeff
    ) {
      return true
    }
  }
  return false
}
const SCHEME = /^([a-z][a-z0-9+.-]*):/i

/**
 * Whether a URL taken from a prop or from data is safe to put in an `href` or
 * `src`. Allows `http:`, `https:`, root-relative (`/x`) and relative (`x`,
 * `./x`, `?q`, `#h`) URLs. Rejects every other scheme (`javascript:`, `data:`,
 * `vbscript:`, ...), protocol-relative URLs (`//host`, `/\host`) and anything
 * containing whitespace or control characters.
 */
export function isSafeUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value === '') return false
  if (hasUnsafeChar(value)) return false
  const scheme = SCHEME.exec(value)
  if (scheme) return /^https?$/i.test(scheme[1] ?? '')
  // Browsers treat a backslash like a slash in special URLs.
  if (/^[/\\]{2}/.test(value) || value.startsWith('/\\') || value.startsWith('\\')) return false
  return true
}

/** `value` when it passes `isSafeUrl`, otherwise `undefined`. */
export function safeUrl(value: string | undefined): string | undefined {
  return isSafeUrl(value) ? value : undefined
}
