import { request } from '../request';
import { z } from 'zod';
import { type AccountMarketSegment, type AccountSortBy, type LeadStatus, accountDirectoryContactPageSchema, accountPageSchema, accountProfileSchema, accountSegmentSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';


export const accountsApi = {
    contacts: (accountId: string, params: { businessLineId?: string; limit?: number; offset?: number } = {}) => request(`/api/v1/accounts/${encodeURIComponent(accountId)}/contacts${buildQueryString(params)}`, accountDirectoryContactPageSchema),
    unlinkContact: (accountId: string, personId: string, businessLineId?: string) => request(`/api/v1/accounts/${encodeURIComponent(accountId)}/contacts/${encodeURIComponent(personId)}${buildQueryString({ businessLineId })}`, z.object({ accountId: z.string().uuid(), personId: z.string().uuid(), status: z.literal('revoked') }), { method: 'DELETE' }),
    restoreContact: (accountId: string, personId: string, businessLineId?: string) => request(`/api/v1/accounts/${encodeURIComponent(accountId)}/contacts/${encodeURIComponent(personId)}/link${buildQueryString({ businessLineId })}`, z.object({ accountId: z.string().uuid(), personId: z.string().uuid(), status: z.literal('active') }), { method: 'POST' }),
    segments: () => request('/api/v1/accounts/segments', z.array(accountSegmentSchema)),
    createSegment: (name: string) => request('/api/v1/accounts/segments', accountSegmentSchema, { method: 'POST', body: JSON.stringify({ name }) }),
    assignSegment: (accountId: string, segmentId: string | null) => request(`/api/v1/accounts/${encodeURIComponent(accountId)}/segment`, z.object({ accountId: z.string().uuid(), segmentId: z.string().uuid().nullable(), segmentName: z.string().nullable() }), { method: 'PATCH', body: JSON.stringify({ segmentId }) }),
    updateProfile: (accountId: string, profile: Partial<z.infer<typeof accountProfileSchema>>) => request(`/api/v1/accounts/${encodeURIComponent(accountId)}/profile`, z.object({ accountId: z.string().uuid(), ...accountProfileSchema.shape }), { method: 'PATCH', body: JSON.stringify(profile) }),
    listPage: (params: { search?: string; businessLineId?: string; leadStatus?: LeadStatus; segmentId?: string; marketSegment?: AccountMarketSegment; withoutMarketSegment?: boolean; studentCountMin?: number; studentCountMax?: number; sortBy?: AccountSortBy; sortDirection?: 'asc' | 'desc'; limit?: number; offset?: number } = {}) => request(`/api/v1/accounts/table${buildQueryString(params)}`, accountPageSchema),
  };
