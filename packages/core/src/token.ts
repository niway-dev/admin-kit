/**
 * Short signed tokens: a JSON payload, an expiry and an HMAC-SHA256 signature
 * keyed by the host's server secret. They prove the kit issued the payload; they
 * do not hide it, so never put a secret inside. Uses Web Crypto only, so it runs
 * on Node, Bun and edge runtimes.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) return null
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function hmacKey(secret: string, purpose: string) {
  // The purpose is part of the key, so a token minted for one use never
  // verifies for another, even with the same payload shape.
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(`${purpose}\u0000${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

/** Signs `payload` for `purpose`, valid for `expiresInSeconds`. */
export async function signToken(
  secret: string,
  purpose: string,
  payload: Record<string, string>,
  expiresInSeconds: number,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + Math.floor(expiresInSeconds)
  const body = toBase64Url(encoder.encode(JSON.stringify({ ...payload, exp })))
  const key = await hmacKey(secret, purpose)
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(body))
  return `${body}.${toBase64Url(new Uint8Array(signature))}`
}

/**
 * The payload of a token signed for `purpose`, or null when the token is
 * malformed, tampered with, signed for another purpose or expired.
 */
export async function verifyToken(
  secret: string,
  purpose: string,
  token: string,
): Promise<Record<string, string> | null> {
  const [body, signature, ...rest] = token.split('.')
  if (!body || !signature || rest.length > 0) return null
  // Any decoding failure (for example `atob` throwing on a length that is 1
  // mod 4) is an invalid token, never an exception.
  try {
    const signatureBytes = fromBase64Url(signature)
    if (!signatureBytes) return null
    const key = await hmacKey(secret, purpose)
    // `verify` compares in constant time.
    const valid = await crypto.subtle.verify('HMAC', key, signatureBytes, encoder.encode(body))
    if (!valid) return null
    const bodyBytes = fromBase64Url(body)
    if (!bodyBytes) return null
    const { exp, ...payload } = JSON.parse(decoder.decode(bodyBytes)) as Record<string, unknown>
    if (typeof exp !== 'number' || exp * 1000 < Date.now()) return null
    return Object.fromEntries(
      Object.entries(payload).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    )
  } catch {
    return null
  }
}
