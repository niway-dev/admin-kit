// What signed in, from its user agent: enough to tell two sessions apart, and
// nothing else of the string.

/** In order: an Edge or Opera user agent also names Chrome, and Chrome names Safari. */
const BROWSERS: [RegExp, string][] = [
  [/\b(Edg|EdgA|EdgiOS)\//, 'Edge'],
  [/\b(OPR|OPT)\//, 'Opera'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  // Both tokens, each looked for once from the start: no two parts that can trade characters.
  [/^(?=.*\bVersion\/\d).*\bSafari\//, 'Safari'],
]

/** In order: iOS says `like Mac OS X`, and Android says `Linux`. */
const SYSTEMS: [RegExp, string][] = [
  [/\b(iPhone|iPad|iPod)\b/, 'iOS'],
  [/\bAndroid\b/, 'Android'],
  [/\bCrOS\b/, 'ChromeOS'],
  [/\bWindows\b/, 'Windows'],
  [/\bMac OS X\b|\bMacintosh\b/, 'macOS'],
  [/\bLinux\b/, 'Linux'],
]

/** Any account chooses its user agent; the ones browsers send are far shorter than this. */
const USER_AGENT_LIMIT = 1024

const first = (names: [RegExp, string][], userAgent: string) =>
  names.find(([pattern]) => pattern.test(userAgent))?.[1]

/** E.g. `Chrome · macOS`, or `null` when neither part is recognized. */
export function deviceLabel(userAgent: string | null | undefined): string | null {
  if (!userAgent) return null
  const read = userAgent.slice(0, USER_AGENT_LIMIT)
  const parts = [first(BROWSERS, read), first(SYSTEMS, read)].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : null
}
