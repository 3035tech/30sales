import { Temporal } from 'temporal-polyfill'

export const OPERATION_TIME_ZONE = 'America/Sao_Paulo'

export function operationDayBoundary(daysOffset = 0): string {
  const date = Temporal.Now.zonedDateTimeISO(OPERATION_TIME_ZONE).toPlainDate().add({ days: daysOffset })
  return date.toZonedDateTime(OPERATION_TIME_ZONE).toInstant().toString()
}

export function operationDateBoundary(value: string, daysOffset = 0): string {
  return Temporal.PlainDate.from(value).add({ days: daysOffset }).toZonedDateTime(OPERATION_TIME_ZONE).toInstant().toString()
}

export function dateTimeInputInOperationTimeZone(value?: string | null): string {
  if (!value) return ''
  return Temporal.Instant.from(value).toZonedDateTimeISO(OPERATION_TIME_ZONE).toPlainDateTime().toString({ smallestUnit: 'minute' })
}

export function instantFromOperationDateTimeInput(value: string): string {
  return Temporal.PlainDateTime.from(value).toZonedDateTime(OPERATION_TIME_ZONE).toInstant().toString()
}

const dtfCache = new Map<string, Intl.DateTimeFormat>()
function getCachedFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}\0${JSON.stringify(options)}`
  let fmt = dtfCache.get(key)
  if (!fmt) { fmt = new Intl.DateTimeFormat(locale, options); dtfCache.set(key, fmt) }
  return fmt
}

export function formatOperationDateTime(value: string | Date, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }): string {
  return getCachedFormatter(locale, { ...options, timeZone: OPERATION_TIME_ZONE }).format(typeof value === 'string' ? new Date(value) : value)
}

export function formatOperationDate(value: string, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  return getCachedFormatter(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`))
}

export function operationDateKey(value: string): string {
  return Temporal.Instant.from(value).toZonedDateTimeISO(OPERATION_TIME_ZONE).toPlainDate().toString()
}

export function operationCalendarDate(daysOffset = 0): string {
  return Temporal.Now.zonedDateTimeISO(OPERATION_TIME_ZONE).toPlainDate().add({ days: daysOffset }).toString()
}

export function operationDateTimeInputToBrowserDate(value: string): Date {
  const parts = Temporal.PlainDateTime.from(value)
  return new Date(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute)
}

export function operationDateTimeInputFromBrowserDate(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}T${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`
}

export function instantToBrowserDateInOperationTimeZone(value: string): Date {
  return operationDateTimeInputToBrowserDate(dateTimeInputInOperationTimeZone(value))
}
