/**
 * The key a person is deduplicated by. Trims and lowercases; it deliberately
 * does not strip `+tags` or Gmail dots, which would merge distinct people on
 * other providers.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}
