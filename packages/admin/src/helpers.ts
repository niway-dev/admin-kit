import type { IconSource } from '@admin-kit/ui'

/** The Badge tone and tile dot of each status. Anything unknown is neutral. */
export const STATUS_TONE: Record<string, 'neutral' | 'accent' | 'positive' | 'warning' | 'danger'> =
  {
    pending: 'warning',
    approved: 'accent',
    rejected: 'danger',
    completed: 'positive',
    revoked: 'neutral',
  }

/**
 * Backend actions carry only an id and a label. Pick a fitting icon from the
 * id, falling back to a bolt, so a row action can be an icon button.
 */
export function actionIcon(id: string): IconSource {
  if (/invite|send/.test(id)) return 'send'
  if (/mail/.test(id)) return 'mail'
  if (/log|contact|note/.test(id)) return 'notebook-pen'
  if (/export|download/.test(id)) return 'download'
  if (/copy/.test(id)) return 'copy'
  return 'zap'
}

/** The sort icon state of a column header. */
export function sortState(
  sort: { by: string; direction: 'asc' | 'desc' },
  column: string,
): 'asc' | 'desc' | 'none' {
  return sort.by === column ? sort.direction : 'none'
}

/** Quote one CSV cell. A leading `=`, `+`, `-` or `@` would run as a formula in a spreadsheet. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value)
  if (value instanceof Date) text = value.toISOString()
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

/** Saves text as a file through a temporary link. */
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function unique(values: (string | null | undefined)[]): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))].toSorted()
}

/** `en` becomes "English" in the panel's language; an unknown code stays as it is. */
export function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}
