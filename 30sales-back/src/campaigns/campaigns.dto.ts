import { z } from 'zod';
import { CAMPAIGN_AUDIENCE_MAX_LEADS, CAMPAIGN_AUDIENCE_PAGE_SIZE, CAMPAIGN_DRAFT_LIMITS, CAMPAIGN_DRAFT_STATUSES, CAMPAIGN_NO_SEND_DATE_LIMITS, CAMPAIGN_TIME_PATTERN } from './campaigns.constants';
import { LEAD_SOURCES, LEAD_STATUSES, SDR_READINESS_BLOCKERS } from '../leads/constants';
import type { LeadRepositoryAccessDto } from '../leads/leads.dto';
import type { ChannelHealthStatus } from '../channels/channels.dto';
import { invalidAssistantMessageTemplateVariables } from '../agents/assistant-message-template';

export const listCampaignDraftsSchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict();
export type ListCampaignDraftsDto = z.infer<typeof listCampaignDraftsSchema>;
export class CampaignDraftListRepositoryDto { constructor(readonly organizationId: string, readonly access: LeadRepositoryAccessDto, readonly query: ListCampaignDraftsDto) {} }

export const createCampaignDraftSchema = z.object({
  name: z.string().trim().min(2).max(CAMPAIGN_DRAFT_LIMITS.name),
  openingMessage: z.string().trim().min(1).max(CAMPAIGN_DRAFT_LIMITS.openingMessage),
  channelId: z.string().uuid(),
  channelIds: z.array(z.string().uuid()).min(1).max(20).optional(),
  windowStart: z.string().regex(CAMPAIGN_TIME_PATTERN),
  windowEnd: z.string().regex(CAMPAIGN_TIME_PATTERN),
  timeZone: z.string().trim().min(1).max(80),
  dailyMessageLimit: z.number().int().min(CAMPAIGN_DRAFT_LIMITS.dailyMessagesMin).max(CAMPAIGN_DRAFT_LIMITS.dailyMessagesMax),
  minimumDelaySeconds: z.number().int().min(CAMPAIGN_DRAFT_LIMITS.delaySecondsMin).max(CAMPAIGN_DRAFT_LIMITS.delaySecondsMax),
  allowSaturday: z.boolean().default(false),
  allowSunday: z.boolean().default(false),
  respectHolidayCalendar: z.boolean().default(true),
}).strict().superRefine((input, context) => {
  const channelIds = input.channelIds ?? [input.channelId];
  if (!channelIds.includes(input.channelId)) context.addIssue({ code: 'custom', path: ['channelIds'], message: 'The primary channel must be selected.' });
  if (new Set(channelIds).size !== channelIds.length) context.addIssue({ code: 'custom', path: ['channelIds'], message: 'A channel can only be selected once.' });
  if (input.windowStart >= input.windowEnd) context.addIssue({ code: 'custom', path: ['windowEnd'], message: 'The end of the sending window must be after its start.' });
  if (invalidAssistantMessageTemplateVariables(input.openingMessage).length > 0) context.addIssue({ code: 'custom', path: ['openingMessage'], message: 'Use only supported first-contact message variables.' });
  try { new Intl.DateTimeFormat('en', { timeZone: input.timeZone }); } catch { context.addIssue({ code: 'custom', path: ['timeZone'], message: 'Choose a valid time zone.' }); }
});
export type CreateCampaignDraftDto = z.infer<typeof createCampaignDraftSchema>;

export const campaignAudiencePreviewQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(CAMPAIGN_AUDIENCE_PAGE_SIZE).default(CAMPAIGN_AUDIENCE_PAGE_SIZE), offset: z.coerce.number().int().min(0).default(0), search: z.string().trim().max(120).default(''), status: z.enum(LEAD_STATUSES).optional(), source: z.enum(LEAD_SOURCES).optional() }).strict();
export type CampaignAudiencePreviewQueryDto = z.infer<typeof campaignAudiencePreviewQuerySchema>;
export const saveCampaignAudienceSchema = z.object({ leadIds: z.array(z.string().uuid()).max(CAMPAIGN_AUDIENCE_MAX_LEADS) }).strict().superRefine((input, context) => {
  if (new Set(input.leadIds).size !== input.leadIds.length) context.addIssue({ code: 'custom', path: ['leadIds'], message: 'A lead can only appear once in a campaign audience.' });
});
export type SaveCampaignAudienceDto = z.infer<typeof saveCampaignAudienceSchema>;
export class CampaignAudiencePreviewRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly access: LeadRepositoryAccessDto, readonly query: CampaignAudiencePreviewQueryDto) {} }
export class CampaignAudienceSaveRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly userId: string, readonly correlationId: string | null, readonly access: LeadRepositoryAccessDto, readonly input: SaveCampaignAudienceDto) {} }
export class CampaignStartCompanyNamesRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly access: LeadRepositoryAccessDto) {} }

export class CampaignDraftCreateRepositoryDto {
  constructor(readonly organizationId: string, readonly userId: string, readonly access: LeadRepositoryAccessDto, readonly correlationId: string | null, readonly input: CreateCampaignDraftDto) {}
}
export type CampaignPreparedCompanyName = { readonly leadId: string; readonly sourceName: string; readonly shortName: string };
export class CampaignStartRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly access: LeadRepositoryAccessDto, readonly campaignDraftId: string, readonly correlationId: string | null, readonly availableChannelIds: string[], readonly preparedCompanyNames: CampaignPreparedCompanyName[]) {} }
export class CampaignStartResultDto { constructor(readonly campaignDraftId: string, readonly queuedCount: number, readonly status: (typeof CAMPAIGN_DRAFT_STATUSES)[number]) {} }
export class CampaignDeliveryReviewRepositoryDto { constructor(readonly organizationId: string, readonly access: LeadRepositoryAccessDto, readonly limit: number, readonly offset: number) {} }
export class CampaignPendingRepliesRepositoryDto { constructor(readonly organizationId: string, readonly access: LeadRepositoryAccessDto, readonly query: ListCampaignDraftsDto) {} }
export class CampaignPendingReplyDto { constructor(readonly campaignDraftId: string, readonly campaignName: string, readonly leadId: string, readonly accountName: string, readonly contactName: string | null, readonly phone: string | null, readonly channelLabel: string, readonly conversationId: string, readonly ownerName: string | null, readonly hasOpenTask: boolean, readonly replyPreview: string | null, readonly repliedAt: string) {} }
export class CampaignPendingRepliesPageDto { constructor(readonly data: CampaignPendingReplyDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {} }
export class CampaignPerformanceRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly access: LeadRepositoryAccessDto) {} }
export class CampaignChannelPerformanceDto { constructor(readonly channelId: string, readonly channelLabel: string, readonly queued: number, readonly processing: number, readonly sent: number, readonly delivered: number, readonly replied: number, readonly meetings: number, readonly opportunitiesCreated: number, readonly won: number, readonly needsReview: number) {} }
export class CampaignVariantPerformanceDto { constructor(readonly variantIndex: number, readonly assigned: number, readonly queued: number, readonly processing: number, readonly sent: number, readonly delivered: number, readonly replied: number) {} }
export class CampaignDailyPerformanceDto { constructor(readonly date: string, readonly sent: number, readonly delivered: number, readonly replied: number, readonly opportunitiesCreated: number, readonly won: number) {} }
export class CampaignPerformanceDto { constructor(readonly campaignDraftId: string, readonly total: number, readonly channels: CampaignChannelPerformanceDto[], readonly variants: CampaignVariantPerformanceDto[], readonly daily: CampaignDailyPerformanceDto[]) {} }
export class CampaignLeadPerformanceRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly access: LeadRepositoryAccessDto, readonly query: ListCampaignDraftsDto) {} }
export class CampaignLeadPerformanceItemDto { constructor(readonly leadId: string, readonly accountName: string, readonly contactName: string | null, readonly phone: string | null, readonly channelId: string, readonly channelLabel: string, readonly outboxStatus: 'pending' | 'published' | 'failed', readonly inProgress: boolean, readonly deliveryState: string | null, readonly replied: boolean, readonly conversationId: string | null, readonly opportunityStage: string | null, readonly opportunityStageLabel: string | null, readonly opportunityCreatedAfterCampaign: boolean, readonly meetingAfterCampaign: boolean, readonly wonAfterCampaign: boolean, readonly sentAt: string | null, readonly variantIndex: number | null, readonly firstMessageText: string | null, readonly segmentName: string | null, readonly marketSegment: string | null, readonly city: string | null, readonly state: string | null) {} }
export class CampaignLeadPerformancePageDto { constructor(readonly campaignDraftId: string, readonly data: CampaignLeadPerformanceItemDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {} }
export class CampaignDeliveryReviewItemDto { constructor(readonly outboxEventId: string, readonly campaignDraftId: string, readonly campaignName: string, readonly leadId: string, readonly accountName: string, readonly contactName: string | null, readonly phone: string | null, readonly deliveryState: string | null, readonly lastErrorCode: string | null, readonly attempts: number, readonly createdAt: string) {} }
export class CampaignDeliveryReviewPageDto { constructor(readonly data: CampaignDeliveryReviewItemDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {} }
export class CampaignDeliveryConfirmRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly access: LeadRepositoryAccessDto, readonly correlationId: string | null, readonly outboxEventId: string) {} }
export class CampaignDeliveryConfirmDto { constructor(readonly outboxEventId: string, readonly status: 'published') {} }
export class CampaignDeliveryRetryRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly access: LeadRepositoryAccessDto, readonly correlationId: string | null, readonly outboxEventId: string) {} }
export class CampaignDeliveryRetryDto { constructor(readonly outboxEventId: string, readonly status: 'pending') {} }
export class CampaignStatusChangeRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly access: LeadRepositoryAccessDto, readonly campaignDraftId: string, readonly correlationId: string | null, readonly fromStatus: 'active' | 'paused', readonly toStatus: 'active' | 'paused') {} }
export class CampaignStatusChangeDto { constructor(readonly campaignDraftId: string, readonly status: (typeof CAMPAIGN_DRAFT_STATUSES)[number]) {} }
export class CampaignDraftDto {
  constructor(readonly id: string, readonly name: string, readonly openingMessage: string, readonly channelId: string, readonly channelName: string, readonly channelPhoneNumber: string, readonly windowStart: string, readonly windowEnd: string, readonly timeZone: string, readonly dailyMessageLimit: number, readonly minimumDelaySeconds: number, readonly allowSaturday: boolean, readonly allowSunday: boolean, readonly respectHolidayCalendar: boolean, readonly status: (typeof CAMPAIGN_DRAFT_STATUSES)[number], readonly audienceLeadCount: number, readonly createdAt: string, readonly channelIds: string[] = [channelId], readonly channelLabels: string[] = [channelName]) {}
}
export class CampaignDraftPageDto {
  constructor(readonly data: CampaignDraftDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {}
}
export class CampaignAudienceLeadDto {
  constructor(readonly leadId: string, readonly accountName: string, readonly contactName: string | null, readonly phone: string | null, readonly status: (typeof LEAD_STATUSES)[number], readonly source: (typeof LEAD_SOURCES)[number], readonly blockers: Array<(typeof SDR_READINESS_BLOCKERS)[number]>, readonly selected: boolean) {}
}
export class CampaignAudiencePreviewDto {
  constructor(readonly leads: CampaignAudienceLeadDto[], readonly pageSummary: { readonly eligible: number; readonly excluded: number }, readonly selectedLeadIds: string[], readonly restrictedSelectedCount: number, readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {}
}
export class CampaignAudienceSaveDto { constructor(readonly campaignDraftId: string, readonly selectedCount: number) {} }
export class CampaignOperationalReadinessDto {
  constructor(readonly campaignDraftId: string, readonly checkedAt: string, readonly audienceCount: number, readonly channel: { readonly active: boolean; readonly configured: boolean; readonly health: ChannelHealthStatus | null }, readonly firstContactPolicies: Array<{ readonly channelId: string; readonly channelName: string; readonly channelPhoneNumber: string; readonly profileName: string | null; readonly profileEnabled: boolean | null; readonly startsAt: string; readonly endsAt: string; readonly timeZone: string; readonly dailyLimit: number | null; readonly dailyUsed: number; readonly allowSaturday: boolean; readonly allowSunday: boolean; readonly respectHolidayCalendar: boolean; readonly canSendNow: boolean; readonly blockedReason: 'profile_disabled' | 'provider_unavailable' | 'channel_quota' | 'daily_limit' | 'outside_window' | 'weekend' | 'holiday' | null; readonly holidayName: string | null }>, readonly quota: { readonly channelLimit: number; readonly channelUsed: number; readonly channelReserved: number; readonly channelRemaining: number }, readonly canQueue: boolean) {}
}
export class CampaignChannelQuotaSnapshotDto { constructor(readonly channelId: string, readonly channelName: string, readonly channelPhoneNumber: string, readonly limit: number, readonly used: number, readonly reserved: number, readonly profileName: string | null, readonly profileEnabled: boolean | null, readonly windowStart: string, readonly windowEnd: string, readonly timeZone: string, readonly firstContactLimit: number | null, readonly firstContactsUsed: number, readonly allowSaturday: boolean, readonly allowSunday: boolean, readonly respectHolidayCalendar: boolean) {} }
export class CampaignOperationalSnapshotDto {
  constructor(readonly channelId: string, readonly provider: 'evolution' | 'whatsapp_cloud_api', readonly audienceCount: number, readonly channelActive: boolean, readonly channelConfigured: boolean, readonly agentReady: boolean, readonly windowStart: string, readonly windowEnd: string, readonly timeZone: string, readonly campaignDailyMessageLimit: number, readonly minimumDelaySeconds: number, readonly allowSaturday: boolean, readonly allowSunday: boolean, readonly respectHolidayCalendar: boolean, readonly channelDailyMessageLimit: number, readonly channelDailyMessageCount: number, readonly openingMessage: string, readonly noSendDates: Array<{ readonly date: string; readonly name: string }>, readonly channelQuotas: CampaignChannelQuotaSnapshotDto[]) {}
}
export class CampaignOperationalSnapshotRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string, readonly access: LeadRepositoryAccessDto) {} }
export class CampaignSelectedChannelsRepositoryDto { constructor(readonly organizationId: string, readonly campaignDraftId: string) {} }
export class CampaignSelectedChannelDto { constructor(readonly id: string, readonly provider: 'evolution' | 'whatsapp_cloud_api', readonly active: boolean, readonly configured: boolean, readonly operationMode: 'inbound' | 'outbound' | 'hybrid') {} }
export const createCampaignNoSendDateSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), name: z.string().trim().min(2).max(CAMPAIGN_NO_SEND_DATE_LIMITS.name) }).strict().superRefine((input, context) => {
  const parsed = new Date(`${input.date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input.date) context.addIssue({ code: 'custom', path: ['date'], message: 'Choose a valid calendar date.' });
});
export type CreateCampaignNoSendDateDto = z.infer<typeof createCampaignNoSendDateSchema>;
export class CampaignNoSendDateDto { constructor(readonly id: string, readonly date: string, readonly name: string, readonly scope: 'national' | 'organization' = 'organization') {} }
export class CampaignNoSendDateMutationRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly correlationId: string | null, readonly input: CreateCampaignNoSendDateDto) {} }
export class CampaignNoSendDateDeleteRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly correlationId: string | null, readonly id: string) {} }
