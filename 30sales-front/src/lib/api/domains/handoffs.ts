import { request } from '../request';
import { z } from 'zod';
import { type HandoffDto, handoffPageSchema, handoffSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';


export const handoffsApi = {
    list: (status: HandoffDto['status'] = 'requested', params: { limit?: number; offset?: number; handoffId?: string; businessLineId?: string } = {}) => request(`/api/v1/handoffs${buildQueryString({ status, ...params, limit: params.limit ?? 100 })}`, z.array(handoffSchema)),
    listPage: (status: HandoffDto['status'], params: { limit: number; offset: number; handoffId?: string; businessLineId?: string; search?: string; sortBy: 'requestedAt' | 'accountName' | 'contactName' | 'nextStepAt'; sortDirection: 'asc' | 'desc' }) => request(`/api/v1/handoffs/page${buildQueryString({ status, ...params })}`, handoffPageSchema),
    create: (input: { leadId: string; reason: string; evidence: string; confirmedFacts: string[]; unknowns: string[]; nextStep: string; nextStepAt: string }) => request('/api/v1/handoffs', handoffSchema, { method: 'POST', body: JSON.stringify(input) }),
    accept: (id: string) => request(`/api/v1/handoffs/${encodeURIComponent(id)}/accept`, handoffSchema, { method: 'PATCH' }),
    returnToSdr: (id: string, input: { reason: string; nextStep: string; dueAt: string }) => request(`/api/v1/handoffs/${encodeURIComponent(id)}/return`, handoffSchema, { method: 'PATCH', body: JSON.stringify(input) }),
  };
