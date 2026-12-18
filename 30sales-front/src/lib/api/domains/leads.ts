import { request } from '../request';
import { z } from 'zod';
import { type AccountMarketSegment, type CreateLeadContactInput, type CreateLeadInput, type CreateLeadWithOpportunityInput, type CreateQualificationFactInput, type LeadSortBy, type LeadStatus, type ContactOutreachBasis, accountContactPageSchema, bulkApproveForSdrResultSchema, leadAssigneeSchema, leadContactSchema, leadDuplicateCheckSchema, leadPageSchema, leadSchema, leadWithOpportunityResultSchema, qualificationFactPageSchema, qualificationFactSchema, qualificationSuggestionsSchema, reviewContactOutreachSchema, sdrPreviewChannelSchema, sdrPreviewSchema, sdrReadinessSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';



function listLeadPage(params: { businessLineId?: string; status?: LeadStatus; source?: CreateLeadInput['source']; assignedToUserId?: string; segmentId?: string; marketSegment?: AccountMarketSegment; withoutMarketSegment?: boolean; studentCountMin?: number; studentCountMax?: number; city?: string; state?: string; search?: string; sortBy?: LeadSortBy; sortDirection?: 'asc' | 'desc'; limit?: number; offset?: number } = {}) {
  return request(`/api/v1/leads/table${buildQueryString(params)}`, leadPageSchema);
}

export const leadsApi = {
    listPage: listLeadPage,
    delete: (id: string) => request(`/api/v1/leads/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), { method: 'DELETE' }),
    sdrReadiness: (id: string) => request(`/api/v1/leads/${encodeURIComponent(id)}/sdr-readiness`, sdrReadinessSchema),
    prepareOutreachCompanyName: (id: string) => request(`/api/v1/leads/${encodeURIComponent(id)}/outreach-company-name`, z.object({ shortName: z.string() })),
    sdrPreviewChannels: () => request('/api/v1/leads/sdr-preview/channels', z.array(sdrPreviewChannelSchema)),
    sdrPreview: (params: { channelId?: string; businessLineId?: string; limit?: number; offset?: number } = {}) => request(`/api/v1/leads/sdr-preview${buildQueryString(params)}`, sdrPreviewSchema),
    checkDuplicates: (input: Pick<CreateLeadInput, 'businessLineId' | 'accountName' | 'email' | 'phone'>) => request('/api/v1/leads/duplicate-check', leadDuplicateCheckSchema, { method: 'POST', body: JSON.stringify({ businessLineId: input.businessLineId, accountName: input.accountName, email: input.email, phone: input.phone }) }),
    assignees: () => request('/api/v1/leads/assignees', z.array(leadAssigneeSchema)),
    assign: (id: string, assignedToUserId: string | null) => request(`/api/v1/leads/${encodeURIComponent(id)}/assignee`, leadSchema, { method: 'PATCH', body: JSON.stringify({ assignedToUserId }) }),
    list: (params: { businessLineId?: string; status?: LeadStatus; assignedToUserId?: string; limit?: number; offset?: number } = {}) => request(`/api/v1/leads${buildQueryString(params)}`, z.array(leadSchema)),
    create: (input: CreateLeadInput) => request('/api/v1/leads', leadSchema, { method: 'POST', body: JSON.stringify(input) }),
    createWithOpportunity: (input: CreateLeadWithOpportunityInput) => request('/api/v1/leads/with-opportunity', leadWithOpportunityResultSchema, { method: 'POST', body: JSON.stringify(input) }),
    updateStatus: (id: string, status: LeadStatus, reason: string) => request(`/api/v1/leads/${encodeURIComponent(id)}/status`, leadSchema, { method: 'PATCH', body: JSON.stringify({ status, reason }) }),
    contacts: (id: string) => request(`/api/v1/leads/${encodeURIComponent(id)}/contacts`, z.array(leadContactSchema)),
    accountContacts: (id: string, params: { limit?: number; offset?: number } = {}) => request(`/api/v1/leads/${encodeURIComponent(id)}/account-contacts${buildQueryString(params)}`, accountContactPageSchema),
    linkAccountContact: (leadId: string, personId: string) => request(`/api/v1/leads/${encodeURIComponent(leadId)}/contacts/link`, leadContactSchema, { method: 'POST', body: JSON.stringify({ personId }) }),
    qualificationFacts: (id: string, params: { limit?: number; offset?: number } = {}) => request(`/api/v1/leads/${encodeURIComponent(id)}/qualification-facts${buildQueryString(params)}`, qualificationFactPageSchema),
    addQualificationFact: (id: string, input: CreateQualificationFactInput) => request(`/api/v1/leads/${encodeURIComponent(id)}/qualification-facts`, qualificationFactSchema, { method: 'POST', body: JSON.stringify(input) }),
    suggestQualificationFacts: (id: string) => request(`/api/v1/leads/${encodeURIComponent(id)}/qualification-suggestions`, qualificationSuggestionsSchema, { method: 'POST' }),
    addContact: (id: string, input: CreateLeadContactInput) => request(`/api/v1/leads/${encodeURIComponent(id)}/contacts`, leadContactSchema, { method: 'POST', body: JSON.stringify(input) }),
    updateContact: (leadId: string, contactId: string, isInterested: boolean) => request(`/api/v1/leads/${encodeURIComponent(leadId)}/contacts/${encodeURIComponent(contactId)}`, leadContactSchema, { method: 'PATCH', body: JSON.stringify({ isInterested }) }),
    reviewContactOutreach: (leadId: string, contactId: string, input: z.infer<typeof reviewContactOutreachSchema>) => request(`/api/v1/leads/${encodeURIComponent(leadId)}/contacts/${encodeURIComponent(contactId)}/outreach-review`, leadContactSchema, { method: 'PATCH', body: JSON.stringify(input) }),
    setPrimaryContact: (leadId: string, contactId: string) => request(`/api/v1/leads/${encodeURIComponent(leadId)}/contacts/${encodeURIComponent(contactId)}/primary`, leadContactSchema, { method: 'PATCH' }),
    bulkApproveForSdr: (input: { leadIds: string[]; outreachBasis: ContactOutreachBasis; outreachEvidence: string }) => request('/api/v1/leads/bulk-approve-for-sdr', bulkApproveForSdrResultSchema, { method: 'POST', body: JSON.stringify(input) }),
  };
