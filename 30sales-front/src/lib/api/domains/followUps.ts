import { request } from '../request';
import { z } from 'zod';
import { buildQueryString } from '../buildQueryString';
import { type CreateFollowUpSequenceInput, type EnrollLeadInput, followUpEnrollmentPageSchema, followUpEnrollmentSchema, followUpSequenceSchema } from '../contracts';

export const followUpsApi = {
  listSequences: () => request('/api/v1/follow-up-sequences', z.array(followUpSequenceSchema)),
  createSequence: (input: CreateFollowUpSequenceInput) => request('/api/v1/follow-up-sequences', followUpSequenceSchema, { method: 'POST', body: JSON.stringify(input) }),
  deleteSequence: (id: string) => request(`/api/v1/follow-up-sequences/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), { method: 'DELETE' }),
  enrollLead: (input: EnrollLeadInput) => request('/api/v1/follow-up-sequences/enrollments', followUpEnrollmentSchema, { method: 'POST', body: JSON.stringify(input) }),
  listEnrollments: (params: { leadId?: string; sequenceId?: string; status?: string; limit?: number; offset?: number } = {}) => request(`/api/v1/follow-up-sequences/enrollments${buildQueryString(params)}`, followUpEnrollmentPageSchema),
  stopEnrollment: (id: string) => request(`/api/v1/follow-up-sequences/enrollments/${encodeURIComponent(id)}`, z.object({ stopped: z.literal(true) }), { method: 'DELETE' }),
};
