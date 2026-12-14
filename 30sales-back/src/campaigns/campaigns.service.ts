import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import { ORGANIZATION_CLOSER_ROLES, ORGANIZATION_MANAGEMENT_ROLES, hasOrganizationRole } from '../auth/authorization.constants';
import { LeadRepositoryAccessDto } from '../leads/leads.dto';
import {
  CampaignAudiencePreviewDto,
  CampaignAudiencePreviewQueryDto,
  CampaignAudiencePreviewRepositoryDto,
  CampaignAudienceSaveDto,
  CampaignAudienceSaveRepositoryDto,
  CampaignDeliveryConfirmDto,
  CampaignDeliveryConfirmRepositoryDto,
  CampaignDeliveryRetryDto,
  CampaignDeliveryRetryRepositoryDto,
  CampaignDeliveryReviewPageDto,
  CampaignDeliveryReviewRepositoryDto,
  CampaignDraftCreateRepositoryDto,
  CampaignDraftDto,
  CampaignDraftListRepositoryDto,
  CampaignDraftPageDto,
  CampaignLeadPerformancePageDto,
  CampaignLeadPerformanceRepositoryDto,
  CampaignNoSendDateDeleteRepositoryDto,
  CampaignNoSendDateDto,
  CampaignNoSendDateMutationRepositoryDto,
  CampaignOperationalReadinessDto,
  CampaignOperationalSnapshotRepositoryDto,
  CampaignPerformanceDto,
  CampaignPerformanceRepositoryDto,
  CampaignPendingRepliesPageDto,
  CampaignPendingRepliesRepositoryDto,
  CampaignSelectedChannelsRepositoryDto,
  CampaignStartRepositoryDto,
  CampaignStartCompanyNamesRepositoryDto,
  CampaignStatusChangeRepositoryDto,
  CreateCampaignNoSendDateDto,
  CreateCampaignDraftDto,
  ListCampaignDraftsDto,
  SaveCampaignAudienceDto,
} from './campaigns.dto';
import { CampaignsRepository } from './campaigns.repository';
import { CampaignHolidaysRepository } from './campaign-holidays.repository';
import { CAMPAIGN_ERROR_CODE, CAMPAIGN_NO_SEND_DATE_ERROR } from './campaigns.constants';
import { ChannelsService } from '../channels/channels.service';
import { CHANNEL_HEALTH_STATUS } from '../channels/channels.dto';
import { CompanyNamePreparationService } from '../leads/company-name-preparation.service';

function localDateAt(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}-${parts.find((part) => part.type === 'day')?.value}`;
}

@Injectable()
export class CampaignsService {
  constructor(
    private readonly tenantAccess: TenantAccessService,
    private readonly repository: CampaignsRepository,
    private readonly holidaysRepository: CampaignHolidaysRepository,
    private readonly channelsService: ChannelsService,
    private readonly companyNameService: CompanyNamePreparationService,
  ) {}
  private access(organizationId: string, userId: string, role: string): LeadRepositoryAccessDto {
    return new LeadRepositoryAccessDto(organizationId, userId, hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(role, ORGANIZATION_CLOSER_ROLES));
  }
  async list(request: ApiRequestDto, query: ListCampaignDraftsDto): Promise<CampaignDraftPageDto> {
    const context = await this.tenantAccess.require(request, 'read');
    return this.repository.list(new CampaignDraftListRepositoryDto(context.organizationId, this.access(context.organizationId, context.userId, context.role), query));
  }
  async performance(request: ApiRequestDto, campaignDraftId: string): Promise<CampaignPerformanceDto> {
    const context = await this.tenantAccess.require(request, 'read');
    const result = await this.repository.performance(new CampaignPerformanceRepositoryDto(context.organizationId, campaignDraftId, this.access(context.organizationId, context.userId, context.role)));
    if (!result) throw new NotFoundException();
    return result;
  }
  async performanceLeads(request: ApiRequestDto, campaignDraftId: string, query: ListCampaignDraftsDto): Promise<CampaignLeadPerformancePageDto> {
    const context = await this.tenantAccess.require(request, 'read');
    const result = await this.repository.performanceLeads(new CampaignLeadPerformanceRepositoryDto(context.organizationId, campaignDraftId, this.access(context.organizationId, context.userId, context.role), query));
    if (!result) throw new NotFoundException();
    return result;
  }
  async pendingReplies(request: ApiRequestDto, query: ListCampaignDraftsDto): Promise<CampaignPendingRepliesPageDto> {
    const context = await this.tenantAccess.require(request, 'read');
    return this.repository.pendingReplies(new CampaignPendingRepliesRepositoryDto(context.organizationId, this.access(context.organizationId, context.userId, context.role), query));
  }
  async create(request: ApiRequestDto, dto: CreateCampaignDraftDto): Promise<CampaignDraftDto> {
    const context = await this.tenantAccess.require(request, 'create');
    const draft = await this.repository.create(new CampaignDraftCreateRepositoryDto(context.organizationId, context.userId, this.access(context.organizationId, context.userId, context.role), request.correlationId, dto));
    if (draft === 'cross_line_channels') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.crossLineChannels, message: 'All selected campaign channels must belong to the same business line.' });
    if (!draft) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.channelUnavailable, message: 'The selected channel is not active and configured in the active organization.' });
    return draft;
  }
  async previewAudience(request: ApiRequestDto, campaignDraftId: string, query: CampaignAudiencePreviewQueryDto): Promise<CampaignAudiencePreviewDto> {
    const context = await this.tenantAccess.require(request, 'read');
    const preview = await this.repository.getAudiencePreview(new CampaignAudiencePreviewRepositoryDto(context.organizationId, campaignDraftId, this.access(context.organizationId, context.userId, context.role), query));
    if (!preview) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    return preview;
  }
  async saveAudience(request: ApiRequestDto, campaignDraftId: string, dto: SaveCampaignAudienceDto): Promise<CampaignAudienceSaveDto> {
    const context = await this.tenantAccess.require(request, 'update');
    const result = await this.repository.saveAudience(new CampaignAudienceSaveRepositoryDto(context.organizationId, campaignDraftId, context.userId, request.correlationId, this.access(context.organizationId, context.userId, context.role), dto));
    if (!result) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    return result;
  }
  async checkOperationalReadiness(request: ApiRequestDto, campaignDraftId: string): Promise<CampaignOperationalReadinessDto> {
    const context = await this.tenantAccess.require(request, 'read', 'integrations');
    const snapshot = await this.repository.operationalSnapshot(new CampaignOperationalSnapshotRepositoryDto(context.organizationId, campaignDraftId, this.access(context.organizationId, context.userId, context.role)));
    if (!snapshot) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    const checkedAt = new Date();
    const selectedChannels = await this.repository.selectedChannels(new CampaignSelectedChannelsRepositoryDto(context.organizationId, campaignDraftId)) ?? [];
    const eligibleChannels = selectedChannels.filter((channel) => channel.active && channel.configured && channel.operationMode !== 'inbound');
    const healthChecks = snapshot.channelActive && snapshot.channelConfigured
      ? await Promise.all(eligibleChannels.map(async (channel) => ({ channel, result: await this.channelsService.checkHealthForOrganization(context.organizationId, channel.id, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), request.correlationId) })))
      : [];
    const readyChecks = healthChecks.filter(({ channel, result }) => channel.provider === 'evolution' ? result?.status === CHANNEL_HEALTH_STATUS.connected : result?.status === CHANNEL_HEALTH_STATUS.reachable);
    const health = readyChecks.find(({ channel }) => channel.id === snapshot.channelId)?.result ?? readyChecks[0]?.result ?? healthChecks[0]?.result ?? null;
    const readyChannelIds = new Set(readyChecks.map(({ channel }) => channel.id));
    const firstContactPolicies = snapshot.channelQuotas.map((channel) => {
      const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: channel.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(checkedAt);
      const weekday = new Intl.DateTimeFormat('en-US', { timeZone: channel.timeZone, weekday: 'short' }).format(checkedAt);
      const weekendBlocked = weekday === 'Sat' ? !channel.allowSaturday : weekday === 'Sun' && !channel.allowSunday;
      const holiday = snapshot.noSendDates.find((date) => date.date === localDateAt(checkedAt, channel.timeZone));
      const holidayBlocked = channel.respectHolidayCalendar && Boolean(holiday);
      const insideWindow = channel.windowStart <= localTime && localTime < channel.windowEnd;
      const channelQuotaAvailable = channel.limit > channel.used + channel.reserved;
      const dailyLimitAvailable = channel.firstContactLimit === null || channel.firstContactsUsed < channel.firstContactLimit;
      const blockedReason: 'profile_disabled' | 'provider_unavailable' | 'channel_quota' | 'daily_limit' | 'outside_window' | 'weekend' | 'holiday' | null = channel.profileEnabled === false ? 'profile_disabled' : !readyChannelIds.has(channel.channelId) ? 'provider_unavailable' : !channelQuotaAvailable ? 'channel_quota' : !dailyLimitAvailable ? 'daily_limit' : weekendBlocked ? 'weekend' : holidayBlocked ? 'holiday' : !insideWindow ? 'outside_window' : null;
      return { channelId: channel.channelId, channelName: channel.channelName, channelPhoneNumber: channel.channelPhoneNumber, profileName: channel.profileName, profileEnabled: channel.profileEnabled, startsAt: channel.windowStart, endsAt: channel.windowEnd, timeZone: channel.timeZone, dailyLimit: channel.firstContactLimit, dailyUsed: channel.firstContactsUsed, allowSaturday: channel.allowSaturday, allowSunday: channel.allowSunday, respectHolidayCalendar: channel.respectHolidayCalendar, canSendNow: blockedReason === null, blockedReason, holidayName: holidayBlocked ? holiday?.name ?? null : null };
    });
    const readyQuotas = snapshot.channelQuotas.filter((channel) => readyChannelIds.has(channel.channelId));
    const channelLimit = readyQuotas.reduce((total, channel) => total + channel.limit, 0);
    const channelUsed = readyQuotas.reduce((total, channel) => total + channel.used, 0);
    const channelReserved = readyQuotas.reduce((total, channel) => total + channel.reserved, 0);
    const channelRemaining = readyQuotas.reduce((total, channel) => total + Math.max(0, channel.limit - channel.used - channel.reserved), 0);
    const providerReady = readyQuotas.length > 0;
    const canQueue = snapshot.agentReady && providerReady && snapshot.audienceCount > 0;
    return new CampaignOperationalReadinessDto(campaignDraftId, checkedAt.toISOString(), snapshot.audienceCount,
      { active: snapshot.channelActive, configured: snapshot.channelConfigured, health: health?.status ?? null },
      firstContactPolicies,
      { channelLimit, channelUsed, channelReserved, channelRemaining },
      canQueue);
  }

  async start(request: ApiRequestDto, campaignDraftId: string) {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const snapshot = await this.repository.operationalSnapshot(new CampaignOperationalSnapshotRepositoryDto(context.organizationId, campaignDraftId, this.access(context.organizationId, context.userId, context.role)));
    if (!snapshot) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    const selectedChannels = await this.repository.selectedChannels(new CampaignSelectedChannelsRepositoryDto(context.organizationId, campaignDraftId));
    if (!selectedChannels?.length) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound });
    const eligibleChannels = selectedChannels.filter((candidate) => candidate.active && candidate.configured && candidate.operationMode !== 'inbound');
    const canManageAllLines = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const healthResults = await Promise.all(eligibleChannels.map((channel) => this.channelsService.checkHealthForOrganization(context.organizationId, channel.id, context.userId, canManageAllLines, request.correlationId)));
    const availableChannelIds = eligibleChannels.filter((channel, i) => {
      const health = healthResults[i];
      return channel.provider === 'evolution' ? health?.status === CHANNEL_HEALTH_STATUS.connected : health?.status === CHANNEL_HEALTH_STATUS.reachable;
    }).map((channel) => channel.id);
    if (!availableChannelIds.length) throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.notReady, message: 'No selected messaging provider is connected and ready.' });
    const access = this.access(context.organizationId, context.userId, context.role);
    const companyNames = await this.repository.companyNamesForStart(new CampaignStartCompanyNamesRepositoryDto(context.organizationId, campaignDraftId, access));
    if (!companyNames) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    if (companyNames.status !== 'draft') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.alreadyStarted, message: 'This campaign has already started.' });
    let preparedCompanyNames: Array<{ leadId: string; sourceName: string; shortName: string }>;
    try {
      const shortenedNames = await this.companyNameService.prepare(companyNames.names.map((candidate) => candidate.accountName));
      preparedCompanyNames = companyNames.names.map((candidate) => ({ leadId: candidate.leadId, sourceName: candidate.accountName, shortName: shortenedNames.get(candidate.accountName) ?? candidate.accountName }));
    } catch {
      throw new ServiceUnavailableException({ code: 'CAMPAIGN_COMPANY_NAME_PREPARATION_FAILED', message: 'Company names could not be prepared. No campaign messages were queued.' });
    }
    const result = await this.repository.start(new CampaignStartRepositoryDto(context.organizationId, context.userId, access, campaignDraftId, request.correlationId, availableChannelIds, preparedCompanyNames));
    if (result === 'not_found') throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign draft was not found in the active organization.' });
    if (result === 'already_started') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.alreadyStarted, message: 'This campaign has already started.' });
    if (result === 'ineligible') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.audienceIneligible, message: 'One or more selected leads are no longer eligible. Refresh the audience preview.' });
    if (result === 'quota_exceeded') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.notReady, message: 'The channel or campaign daily quota does not have capacity for the selected audience.' });
    if (result === 'not_ready') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.notReady, message: 'The campaign is outside its sending window or falls on a no-send date.' });
    return result;
  }

  async pause(request: ApiRequestDto, campaignDraftId: string) {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const result = await this.repository.changeStatus(new CampaignStatusChangeRepositoryDto(context.organizationId, context.userId, this.access(context.organizationId, context.userId, context.role), campaignDraftId, request.correlationId, 'active', 'paused'));
    if (result === 'not_found') throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound });
    if (result === 'invalid_state') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.invalidState });
    return result;
  }

  async resume(request: ApiRequestDto, campaignDraftId: string) {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const result = await this.repository.changeStatus(new CampaignStatusChangeRepositoryDto(context.organizationId, context.userId, this.access(context.organizationId, context.userId, context.role), campaignDraftId, request.correlationId, 'paused', 'active'));
    if (result === 'not_found') throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound });
    if (result === 'invalid_state') throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.invalidState });
    return result;
  }

  async deliveryReview(request: ApiRequestDto, query: ListCampaignDraftsDto): Promise<CampaignDeliveryReviewPageDto> {
    const context = await this.tenantAccess.require(request, 'read', 'integrations');
    return this.repository.listDeliveryReview(new CampaignDeliveryReviewRepositoryDto(context.organizationId, this.access(context.organizationId, context.userId, context.role), query.limit, query.offset));
  }

  async confirmDelivery(request: ApiRequestDto, outboxEventId: string): Promise<CampaignDeliveryConfirmDto> {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const result = await this.repository.confirmDelivery(new CampaignDeliveryConfirmRepositoryDto(context.organizationId, context.userId, this.access(context.organizationId, context.userId, context.role), request.correlationId, outboxEventId));
    if (!result) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign delivery review was not found in the active organization.' });
    return result;
  }

  async retryDelivery(request: ApiRequestDto, outboxEventId: string): Promise<CampaignDeliveryRetryDto> {
    const context = await this.tenantAccess.require(request, 'manage', 'integrations');
    const result = await this.repository.retryDelivery(new CampaignDeliveryRetryRepositoryDto(context.organizationId, context.userId, this.access(context.organizationId, context.userId, context.role), request.correlationId, outboxEventId));
    if (!result) throw new NotFoundException({ code: CAMPAIGN_ERROR_CODE.draftNotFound, message: 'The campaign delivery review could not be requeued.' });
    return result;
  }

  async listNoSendDates(request: ApiRequestDto): Promise<CampaignNoSendDateDto[]> {
    const context = await this.tenantAccess.require(request, 'read');
    return this.holidaysRepository.listNoSendDates(context.organizationId);
  }
  async createNoSendDate(request: ApiRequestDto, input: CreateCampaignNoSendDateDto): Promise<CampaignNoSendDateDto> {
    const context = await this.tenantAccess.require(request, 'update');
    const result = await this.holidaysRepository.createNoSendDate(new CampaignNoSendDateMutationRepositoryDto(context.organizationId, context.userId, request.correlationId, input));
    if (result === 'duplicate') throw new ConflictException({ code: CAMPAIGN_NO_SEND_DATE_ERROR.duplicate, message: 'A no-send date is already configured for this organization.' });
    if (result === 'limit_reached') throw new ConflictException({ code: CAMPAIGN_NO_SEND_DATE_ERROR.limit, message: 'The organization has reached its no-send date limit.' });
    return result;
  }
  async importNationalHolidays(request: ApiRequestDto): Promise<CampaignNoSendDateDto[]> {
    await this.tenantAccess.require(request, 'read');
    return this.holidaysRepository.importNationalHolidays();
  }
  async deleteNoSendDate(request: ApiRequestDto, id: string): Promise<{ readonly deleted: true }> {
    const context = await this.tenantAccess.require(request, 'update');
    const deleted = await this.holidaysRepository.deleteNoSendDate(new CampaignNoSendDateDeleteRepositoryDto(context.organizationId, context.userId, request.correlationId, id));
    if (!deleted) throw new NotFoundException({ code: CAMPAIGN_NO_SEND_DATE_ERROR.notFound, message: 'The no-send date was not found in the active organization.' });
    return { deleted: true };
  }
}
