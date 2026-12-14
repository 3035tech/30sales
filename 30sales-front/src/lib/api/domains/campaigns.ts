import { request } from '../request';
import { z } from 'zod';
import { type CreateCampaignDraftInput, campaignAudiencePreviewSchema, campaignAudienceSaveSchema, campaignDeliveryConfirmSchema, campaignDeliveryRetrySchema, campaignDeliveryReviewPageSchema, campaignDraftPageSchema, campaignDraftSchema, campaignLeadPerformancePageSchema, campaignNoSendDateSchema, campaignOperationalReadinessSchema, campaignPerformanceSchema, campaignPendingRepliesPageSchema, campaignStartResultSchema, campaignStatusChangeSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';


export const campaignsApi = {
    listDrafts: (params: { limit?: number; offset?: number } = {}) => request(`/api/v1/campaign-drafts${buildQueryString(params)}`, campaignDraftPageSchema),
    createDraft: (input: CreateCampaignDraftInput) => request('/api/v1/campaign-drafts', campaignDraftSchema, { method: 'POST', body: JSON.stringify(input) }),
    previewAudience: (id: string, params: { limit?: number; offset?: number; search?: string; status?: string; source?: string } = {}) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/audience/preview${buildQueryString(params)}`, campaignAudiencePreviewSchema),
    saveAudience: (id: string, leadIds: string[]) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/audience`, campaignAudienceSaveSchema, { method: 'PUT', body: JSON.stringify({ leadIds }) }),
    operationalReadiness: (id: string) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/operational-readiness`, campaignOperationalReadinessSchema),
    performance: (id: string) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/performance`, campaignPerformanceSchema),
    performanceLeads: (id: string, params: { limit?: number; offset?: number } = {}) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/performance/leads${buildQueryString(params)}`, campaignLeadPerformancePageSchema),
    pendingReplies: (params: { limit?: number; offset?: number } = {}) => request(`/api/v1/campaign-drafts/pending-replies${buildQueryString(params)}`, campaignPendingRepliesPageSchema),
    startDraft: (id: string) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/start`, campaignStartResultSchema, { method: 'POST' }),
    pauseDraft: (id: string) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/pause`, campaignStatusChangeSchema, { method: 'POST' }),
    resumeDraft: (id: string) => request(`/api/v1/campaign-drafts/${encodeURIComponent(id)}/resume`, campaignStatusChangeSchema, { method: 'POST' }),
    listDeliveryReview: (params: { limit?: number; offset?: number } = {}) => request(`/api/v1/campaign-drafts/delivery-review${buildQueryString(params)}`, campaignDeliveryReviewPageSchema),
    confirmDeliverySent: (id: string) => request(`/api/v1/campaign-drafts/delivery-review/${encodeURIComponent(id)}/confirm-sent`, campaignDeliveryConfirmSchema, { method: 'POST' }),
    confirmDeliveryNotSent: (id: string) => request(`/api/v1/campaign-drafts/delivery-review/${encodeURIComponent(id)}/confirm-not-sent`, campaignDeliveryRetrySchema, { method: 'POST' }),
    listNoSendDates: () => request('/api/v1/campaign-drafts/holiday-calendar', z.array(campaignNoSendDateSchema)),
    addNoSendDate: (input: { date: string; name: string }) => request('/api/v1/campaign-drafts/holiday-calendar', campaignNoSendDateSchema, { method: 'POST', body: JSON.stringify(input) }),
    importNationalHolidays: () => request('/api/v1/campaign-drafts/holiday-calendar/import-national', z.array(campaignNoSendDateSchema), { method: 'POST' }),
    deleteNoSendDate: (id: string) => request(`/api/v1/campaign-drafts/holiday-calendar/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), { method: 'DELETE' }),
  };
