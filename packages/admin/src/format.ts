import type { FieldDescriptor } from '@admin-kit/core/client'

export type CellValue = string | number | boolean | Date | null | undefined

/** Dates cross the wire as ISO strings; both forms show as a localized date. */
export function formatDate(value: CellValue, locale: string): string | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

/** A local date and time that names its zone, for an instant someone will act on. */
export function formatInstant(value: Date | string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date)
}

/** The text of one cell, or `null` when the value is empty (the caller shows a dash). */
export function formatField(
  field: Pick<FieldDescriptor, 'type'>,
  value: CellValue,
  locale: string,
  labels: { yes: string; no: string },
): string | null {
  if (value === null || value === undefined || value === '') return null
  if (field.type === 'boolean') return value ? labels.yes : labels.no
  if (field.type === 'date') return formatDate(value, locale)
  if (field.type === 'number') return new Intl.NumberFormat(locale).format(Number(value))
  return String(value)
}

/** `Oct 11`: the compact date the dense tables use. */
export function formatShortDate(value: CellValue, locale: string): string | null {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(date)
}
