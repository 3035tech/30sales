export interface AssistantProfileSchedule {
  readonly outreachWindowStart: string;
  readonly outreachWindowEnd: string;
  readonly outreachTimeZone: string;
  readonly outreachAllowSaturday: boolean;
  readonly outreachAllowSunday: boolean;
  readonly outreachRespectHolidayCalendar?: boolean;
}

export function isAssistantProfileAllowedAt(input: { schedule: AssistantProfileSchedule; at: Date; isHoliday: boolean }): boolean {
  const { schedule, at, isHoliday } = input;
  if (schedule.outreachRespectHolidayCalendar && isHoliday) return false;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: schedule.outreachTimeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const weekday = parts.find(({ type }) => type === 'weekday')?.value;
  if (weekday === 'Sat' && !schedule.outreachAllowSaturday || weekday === 'Sun' && !schedule.outreachAllowSunday) return false;
  const hour = Number(parts.find(({ type }) => type === 'hour')?.value ?? -1);
  const minute = Number(parts.find(({ type }) => type === 'minute')?.value ?? -1);
  const currentMinutes = hour * 60 + minute;
  const start = Number(schedule.outreachWindowStart.slice(0, 2)) * 60 + Number(schedule.outreachWindowStart.slice(3, 5));
  const end = Number(schedule.outreachWindowEnd.slice(0, 2)) * 60 + Number(schedule.outreachWindowEnd.slice(3, 5));
  if (schedule.outreachWindowStart === '00:00' && schedule.outreachWindowEnd === '23:59') return true;
  return currentMinutes >= start && currentMinutes < end;
}
