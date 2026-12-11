import { z } from 'zod';

export const googleOAuthCallbackSchema = z.object({ state: z.string().min(32).max(256), code: z.string().min(1).max(4096).optional(), error: z.string().max(200).optional() }).strict();
export const createGoogleMeetSchema = z.object({ opportunityId: z.string().uuid() }).strict();
export const scheduleGoogleMeetSchema = z.object({ opportunityId: z.string().uuid(), idempotencyKey: z.string().uuid(), startAt: z.string().datetime({ offset: true }), endAt: z.string().datetime({ offset: true }), timeZone: z.string().min(1).max(100) }).strict().superRefine((value, ctx) => {
  const start = Date.parse(value.startAt); const end = Date.parse(value.endAt);
  if (start <= Date.now()) ctx.addIssue({ code: 'custom', message: 'Choose a future meeting start time.', path: ['startAt'] });
  if (end <= start || end - start > 8 * 60 * 60_000) ctx.addIssue({ code: 'custom', message: 'Choose a meeting end time after the start and within 8 hours.', path: ['endAt'] });
  try { new Intl.DateTimeFormat('en', { timeZone: value.timeZone }); } catch { ctx.addIssue({ code: 'custom', message: 'Choose a valid IANA time zone.', path: ['timeZone'] }); }
});
export class GoogleCalendarStatusDto {
  constructor(readonly configured: boolean, readonly connected: boolean, readonly canCreateMeet: boolean, readonly canScheduleMeeting: boolean, readonly email: string | null, readonly connectedAt: string | null) {}
}
export class GoogleCalendarAuthorizationDto { constructor(readonly authorizationUrl: string) {} }
export class GoogleMeetLinkDto { constructor(readonly id: string, readonly opportunityId: string, readonly meetingUri: string, readonly createdAt: string) {} }
export class GoogleTaskMeetLinkDto { constructor(readonly id: string, readonly taskId: string, readonly meetingUri: string, readonly createdAt: string) {} }
export class ScheduledGoogleMeetDto { constructor(readonly id: string, readonly opportunityId: string, readonly meetingUri: string, readonly calendarEventId: string, readonly scheduledStartAt: string, readonly scheduledEndAt: string, readonly timeZone: string, readonly createdAt: string) {} }
