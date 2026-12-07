export type BusinessHourWindow = { dayOfWeek: number; startTime: string; endTime: string }
export type BusinessScheduleException = { localDate: string; assistantEnabled: boolean; startTime: string | null; endTime: string | null; endDayOffset: number | null }

type TimeInterval = { start: number; end: number; origin: string }

export function businessMinutesBetween(start: Date, end: Date, hours: BusinessHourWindow[], timeZone: string, exceptions: BusinessScheduleException[] = []): number | null {
  if (!hours.length) return null
  if (end <= start) return 0
  const firstDate = shiftLocalDate(localDateAt(start, timeZone), -6)
  const lastDate = localDateAt(end, timeZone)
  const exceptionsByDate = new Map(exceptions.filter((exception) => exception.localDate >= firstDate && exception.localDate <= lastDate).map((exception) => [exception.localDate, exception]))
  const intervals: TimeInterval[] = []
  let date = firstDate
  while (date <= lastDate) {
    const exception = exceptionsByDate.get(date)
    if (!exception) {
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
      const window = hours.find((item) => item.dayOfWeek === weekday)
      if (window) {
        const nextDate = shiftLocalDate(date, 1)
        const endDate = window.endTime <= window.startTime ? nextDate : date
        intervals.push({ start: localTimeToInstant(date, window.startTime, timeZone), end: localTimeToInstant(endDate, window.endTime, timeZone), origin: date })
      }
    } else if (exception.assistantEnabled) {
      if (exception.startTime === null || exception.endTime === null) {
        intervals.push({ start: localTimeToInstant(date, '00:00', timeZone), end: localTimeToInstant(shiftLocalDate(date, 1), '00:00', timeZone), origin: date })
      } else {
        intervals.push({ start: localTimeToInstant(date, exception.startTime, timeZone), end: localTimeToInstant(shiftLocalDate(date, exception.endDayOffset ?? 0), exception.endTime, timeZone), origin: date })
      }
    }
    date = shiftLocalDate(date, 1)
  }

  const exceptionDates = [...exceptionsByDate.keys()]
  const segments = intervals.flatMap((interval) => {
    let parts: Array<{ start: number; end: number }> = [{ start: interval.start, end: interval.end }]
    for (const exceptionDate of exceptionDates) {
      if (exceptionDate === interval.origin) continue
      const blockStart = localTimeToInstant(exceptionDate, '00:00', timeZone)
      const blockEnd = localTimeToInstant(shiftLocalDate(exceptionDate, 1), '00:00', timeZone)
      parts = parts.flatMap((part) => part.end <= blockStart || part.start >= blockEnd ? [part] : [
        ...(part.start < blockStart ? [{ start: part.start, end: blockStart }] : []),
        ...(part.end > blockEnd ? [{ start: blockEnd, end: part.end }] : []),
      ])
    }
    return parts
  }).filter((interval) => interval.end > start.getTime() && interval.start < end.getTime())
    .map((interval) => ({ start: Math.max(interval.start, start.getTime()), end: Math.min(interval.end, end.getTime()) }))
    .sort((left, right) => left.start - right.start)

  let totalMilliseconds = 0
  let mergedStart: number | null = null
  let mergedEnd = 0
  for (const interval of segments) {
    if (mergedStart === null) { mergedStart = interval.start; mergedEnd = interval.end; continue }
    if (interval.start <= mergedEnd) mergedEnd = Math.max(mergedEnd, interval.end)
    else { totalMilliseconds += mergedEnd - mergedStart; mergedStart = interval.start; mergedEnd = interval.end }
  }
  if (mergedStart !== null) totalMilliseconds += mergedEnd - mergedStart
  return totalMilliseconds / 60_000
}

export function localDateAt(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}-${parts.find((part) => part.type === 'day')?.value}`
}

function shiftLocalDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function localTimeToInstant(localDate: string, time: string, timeZone: string): number {
  const [year, month, day] = localDate.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const desired = Date.UTC(year, month - 1, day, hour, minute)
  let result = desired
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(result))
    const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value)
    result += desired - Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'))
  }
  return result
}
