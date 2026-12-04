export interface AssistantProfileSchedule {
  readonly outreachWindowStart: string;
  readonly outreachWindowEnd: string;
  readonly outreachTimeZone: string;
  readonly outreachAllowSaturday: boolean;
  readonly outreachAllowSunday: boolean;
  readonly outreachRespectHolidayCalendar?: boolean;
}

export function assistantSchedulesOverlap(left: AssistantProfileSchedule, right: AssistantProfileSchedule): boolean {
  if (left.outreachTimeZone !== right.outreachTimeZone) return true;
  return left.outreachWindowStart < right.outreachWindowEnd && right.outreachWindowStart < left.outreachWindowEnd;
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
  return currentMinutes >= start && currentMinutes < end;
}
