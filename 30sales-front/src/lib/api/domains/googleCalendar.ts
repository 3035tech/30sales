import { z } from 'zod'
import { request } from '../request'

const googleCalendarStatusSchema = z.object({ configured: z.boolean(), connected: z.boolean(), canCreateMeet: z.boolean(), canScheduleMeeting: z.boolean(), email: z.string().email().nullable(), connectedAt: z.string().datetime().nullable() }).strict()
const authorizationSchema = z.object({ authorizationUrl: z.string().url() }).strict()
const disconnectedSchema = z.object({ connected: z.literal(false) }).strict()
const meetingSchema = z.object({ id: z.string().uuid(), opportunityId: z.string().uuid(), meetingUri: z.string().url(), createdAt: z.string().datetime() }).strict()
const taskMeetingSchema = z.object({ id: z.string().uuid(), taskId: z.string().uuid(), meetingUri: z.string().url(), createdAt: z.string().datetime() }).strict()
const scheduledMeetingSchema = z.object({ id: z.string().uuid(), opportunityId: z.string().uuid(), meetingUri: z.string().url(), calendarEventId: z.string(), scheduledStartAt: z.string().datetime(), scheduledEndAt: z.string().datetime(), timeZone: z.string(), createdAt: z.string().datetime() }).strict()
const meetingListSchema = z.array(z.object({ id: z.string().uuid(), meetingUri: z.string().url(), calendarEventId: z.string().nullable(), scheduledStartAt: z.string().datetime().nullable(), scheduledEndAt: z.string().datetime().nullable(), timeZone: z.string().nullable(), createdAt: z.string().datetime() }).strict())

export const googleCalendarApi = {
  status: () => request('/api/v1/integrations/google/calendar/status', googleCalendarStatusSchema),
  authorization: () => request('/api/v1/integrations/google/calendar/authorization', authorizationSchema, { method: 'POST' }),
  createMeeting: (opportunityId: string) => request('/api/v1/integrations/google/calendar/meetings', meetingSchema, { method: 'POST', body: JSON.stringify({ opportunityId }) }),
  createTaskMeeting: (taskId: string) => request(`/api/v1/integrations/google/calendar/tasks/${encodeURIComponent(taskId)}/meetings`, taskMeetingSchema, { method: 'POST' }),
  scheduleMeeting: (input: { opportunityId: string; idempotencyKey: string; startAt: string; endAt: string; timeZone: string }) => request('/api/v1/integrations/google/calendar/meetings/schedule', scheduledMeetingSchema, { method: 'POST', body: JSON.stringify(input) }),
  meetings: (opportunityId: string) => request(`/api/v1/integrations/google/calendar/meetings?opportunityId=${encodeURIComponent(opportunityId)}`, meetingListSchema),
  disconnect: () => request('/api/v1/integrations/google/calendar', disconnectedSchema, { method: 'DELETE' }),
}
