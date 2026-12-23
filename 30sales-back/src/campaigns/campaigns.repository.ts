import { ConflictException, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { and, count, desc, eq, exists, ilike, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { database } from '../db';
import { accountSegments, accounts, activities, agentSettings, assistantProfiles, auditEvents, businessLineMembers, businessLines, campaignDraftAudiences, campaignDraftChannels, campaignDrafts, campaignNationalHolidays, campaignNoSendDates, channelBusinessHours, conversations, leadContacts, leadStatusHistory, leads, messages, messagingChannels, opportunities, people, pipelineStages, outboxEvents, tasks } from '../db/schema';
import { AUDIT_ACTOR_TYPE } from '../auth/authorization.constants';
import { CONTACT_OUTREACH_DECISION, LEAD_STATUS, SDR_ACTIVE_CONVERSATION_STATUSES, SDR_AGENT_KEY, SDR_READINESS_BLOCKER, SDR_READINESS_BLOCKERS } from '../leads/constants';
import { CAMPAIGN_ATTRIBUTABLE_DELIVERY_STATES, CAMPAIGN_AUDIENCE_AUDIT_ACTION, CAMPAIGN_AUDIENCE_MAX_LEADS, CAMPAIGN_AUDIT, CAMPAIGN_DELIVERED_STATES, CAMPAIGN_DRAFT_LIMITS, CAMPAIGN_DRAFT_STATUS, CAMPAIGN_ERROR_CODE, CAMPAIGN_MEETING_ACTIVITY_TYPE, CAMPAIGN_OUTBOX_STATUS, CAMPAIGN_OUTREACH_EVENT, CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX, CAMPAIGN_OUTREACH_LEASE_SECONDS, CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS, CAMPAIGN_OUTREACH_REVIEW_CODE, CAMPAIGN_PENDING_REPLY_CONVERSATION_STATUSES, CAMPAIGN_REQUIRED_AGENT_TYPE, CAMPAIGN_TIME_ZONE_DEFAULT, CAMPAIGN_WON_OPPORTUNITY_STAGE, DATABASE_FOREIGN_KEY_VIOLATION_CODE } from './campaigns.constants';
import { CampaignAudienceLeadDto, CampaignAudiencePreviewDto, CampaignAudiencePreviewRepositoryDto, CampaignAudienceSaveDto, CampaignAudienceSaveRepositoryDto, CampaignChannelPerformanceDto, CampaignChannelQuotaSnapshotDto, CampaignDailyPerformanceDto, CampaignDeliveryConfirmDto, CampaignDeliveryConfirmRepositoryDto, CampaignDeliveryRetryDto, CampaignDeliveryRetryRepositoryDto, CampaignDeliveryReviewItemDto, CampaignDeliveryReviewPageDto, CampaignDeliveryReviewRepositoryDto, CampaignDraftCreateRepositoryDto, CampaignDraftDto, CampaignDraftListRepositoryDto, CampaignDraftPageDto, CampaignLeadPerformanceItemDto, CampaignLeadPerformancePageDto, CampaignLeadPerformanceRepositoryDto, CampaignOperationalSnapshotDto, CampaignOperationalSnapshotRepositoryDto, CampaignPerformanceDto, CampaignPerformanceRepositoryDto, CampaignPendingReplyDto, CampaignPendingRepliesPageDto, CampaignPendingRepliesRepositoryDto, CampaignSelectedChannelDto, CampaignSelectedChannelsRepositoryDto, CampaignStartCompanyNamesRepositoryDto, CampaignStartRepositoryDto, CampaignStartResultDto, CampaignStatusChangeDto, CampaignStatusChangeRepositoryDto, CampaignVariantPerformanceDto } from './campaigns.dto';
import type { LeadRepositoryAccessDto } from '../leads/leads.dto';
import type { SQL } from 'drizzle-orm';
import { CHANNEL_QUOTA_COUNTED_DIRECTION, CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE } from '../channels/channels.constants';
import { isWithinBusinessHours } from '../channels/channel-assistant-schedule';
import { z } from 'zod';
import { channelOperationModeSchema, channelProviderSchema } from '../channels/channels.dto';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { hasOrganizationRole, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { applyPendingEvolutionMessageStatuses } from '../webhooks/pending-message-statuses';
import { renderAssistantMessageTemplate } from '../agents/assistant-message-template';

const campaignDeliveryConfirmationPayloadSchema = z.object({ campaignDraftId: z.string().min(1), leadId: z.string().min(1) });
const campaignOutreachPayloadSchema = z.object({ organizationId: z.string().min(1), actorUserId: z.string().min(1), campaignDraftId: z.string().min(1), channelId: z.string().min(1), channelDisplayName: z.string().optional(), channelPhoneNumber: z.string().optional(), leadId: z.string().min(1), reservedDate: z.string().optional(), assistantProfileId: z.string().min(1).nullable().optional(), variantIndex: z.number().int().min(0).max(19).nullable().optional(), bodyText: z.string().min(1).max(4096).optional(), scheduleDate: z.string().optional(), scheduleStartedAt: z.string().datetime().optional(), scheduleProfileVersion: z.number().int().nullable().optional(), forceReschedule: z.boolean().optional(), sendStartedAt: z.string().datetime().optional(), attributionSnapshot: z.object({ segmentId: z.string().uuid().nullable(), segmentName: z.string().nullable(), marketSegment: z.string().nullable(), city: z.string().nullable(), state: z.string().nullable(), sentLocalDate: z.string().date() }).optional() });

function campaignLeadAccessCondition(access: LeadRepositoryAccessDto): SQL | undefined {
  if (access.canManageAll) return undefined;
  const assigned = eq(leads.assignedToUserId, access.userId);
  if (!access.includeOwnedOpportunities) return assigned;
  return or(assigned, exists(database.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.organizationId, access.organizationId), eq(opportunities.leadId, leads.id), eq(opportunities.ownerUserId, access.userId)))));
}

function campaignLineAccessCondition(access: LeadRepositoryAccessDto): SQL | undefined {
  if (access.canManageAll) return undefined;
  return exists(database.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
    .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
    .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
    .where(and(eq(businessLineMembers.organizationId, access.organizationId), eq(businessLineMembers.businessLineId, messagingChannels.businessLineId), eq(authMember.userId, access.userId), eq(businessLines.status, 'active'))));
}

function validRecipientPhone(phone: string | null): boolean {
  const digits = phone?.replace(/\D/g, '') ?? '';
  return digits.length >= 8 && digits.length <= 15;
}

function resolveRecipientPhone(contactPhone: string | null, companyPhone: string | null): string | null {
  return validRecipientPhone(contactPhone) ? contactPhone : validRecipientPhone(companyPhone) ? companyPhone : null;
}

const attributableDeliveryStateSql = sql.join(CAMPAIGN_ATTRIBUTABLE_DELIVERY_STATES.map((state) => sql`${state}`), sql`, `);
const deliveredStateSql = sql.join(CAMPAIGN_DELIVERED_STATES.map((state) => sql`${state}`), sql`, `);

function audienceBlockers(candidate: { status: typeof leads.$inferSelect.status; primaryContactId: string | null; phone: string | null; hasConversation: boolean; hasPriorCampaignOutreach: boolean; outreachDecision: typeof leadContacts.$inferSelect.outreachDecision | null }, channelReady: boolean, agentReady: boolean, expectedStatus: typeof leads.$inferSelect.status = LEAD_STATUS.ready): Array<(typeof SDR_READINESS_BLOCKERS)[number]> {
  const blockers: Array<(typeof SDR_READINESS_BLOCKERS)[number]> = [];
  if (candidate.status === LEAD_STATUS.doNotContact) blockers.push(SDR_READINESS_BLOCKER.doNotContact);
  else if (candidate.status !== expectedStatus) blockers.push(SDR_READINESS_BLOCKER.leadNotReady);
  if (!candidate.primaryContactId) blockers.push(SDR_READINESS_BLOCKER.primaryContactMissing);
  if (!validRecipientPhone(candidate.phone)) blockers.push(SDR_READINESS_BLOCKER.phoneMissing);
  if (!channelReady) blockers.push(SDR_READINESS_BLOCKER.activeChannelMissing);
  if (!agentReady) blockers.push(SDR_READINESS_BLOCKER.assistantDisabled);
  if (candidate.hasConversation) blockers.push(SDR_READINESS_BLOCKER.existingConversation);
  if (candidate.hasPriorCampaignOutreach) blockers.push(SDR_READINESS_BLOCKER.priorCampaignOutreach);
  if (candidate.outreachDecision === CONTACT_OUTREACH_DECISION.blocked) blockers.push(SDR_READINESS_BLOCKER.contactOutreachBlocked);
  else if (!candidate.outreachDecision || candidate.outreachDecision === CONTACT_OUTREACH_DECISION.pending) blockers.push(SDR_READINESS_BLOCKER.contactPermissionUnverified);
  return blockers;
}

function getLocalCampaignDateTime(date: Date, timeZone: string): { date: string; time: string; second: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}`, second: Number(get('second')) };
}

function isCampaignBusinessDay(date: Date, timeZone: string, allowSaturday: boolean, allowSunday: boolean): boolean {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
  return weekday === 'Sat' ? allowSaturday : weekday === 'Sun' ? allowSunday : true;
}

function shiftCampaignDate(localDate: string, days: number): string {
  const date = new Date(`${localDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function nextCampaignSendingDate(input: { date: string; timeZone: string; allowSaturday: boolean; allowSunday: boolean; respectHolidayCalendar: boolean; blockedDates: Set<string> }): string {
  let date = input.date;
  for (let attempt = 0; attempt < 370; attempt += 1) {
    const midday = campaignLocalTimeAsUtc(date, '12:00', input.timeZone);
    if (isCampaignBusinessDay(midday, input.timeZone, input.allowSaturday, input.allowSunday) && (!input.respectHolidayCalendar || !input.blockedDates.has(date))) return date;
    date = shiftCampaignDate(date, 1);
  }
  return input.date;
}

function campaignLocalTimeAsUtc(localDate: string, localTime: string, timeZone: string): Date {
  const [year, month, day] = localDate.split('-').map(Number);
  const [hour, minute] = localTime.split(':').map(Number);
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(localAsUtc));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const observedAsUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return new Date(localAsUtc - (observedAsUtc - localAsUtc));
}

function randomizedOutreachTimes(input: { startAt: Date; endAt: Date; count: number; minimumDelaySeconds: number }): Date[] {
  if (input.count <= 0 || input.endAt <= input.startAt) return [];
  const windowSeconds = (input.endAt.getTime() - input.startAt.getTime()) / 1000;
  const count = Math.min(input.count, Math.max(1, Math.floor(windowSeconds / input.minimumDelaySeconds)));
  const intervalSeconds = windowSeconds / count;
  const jitterSeconds = Math.max(0, Math.min(intervalSeconds * 0.28, (intervalSeconds - input.minimumDelaySeconds) / 2));
  return Array.from({ length: count }, (_, index) => {
    const randomUnit = randomBytes(4).readUInt32BE(0) / 0xffffffff;
    const offsetSeconds = (index + 0.5) * intervalSeconds + (randomUnit * 2 - 1) * jitterSeconds;
    return new Date(input.startAt.getTime() + offsetSeconds * 1000);
  });
}

@Injectable()
export class CampaignsRepository {
  private async hasReadyOutboundAssistant(organizationId: string, businessLineId: string, channelIds: string[], legacyAgentReady: boolean): Promise<boolean> {
    if (channelIds.length === 0) return false;
    const channels = await database.select({ id: messagingChannels.id, profileId: messagingChannels.outboundAssistantProfileId, operationMode: messagingChannels.operationMode, isActive: messagingChannels.isActive, configured: sql<boolean>`(${messagingChannels.credentialsCiphertext} is not null and ${messagingChannels.credentialsIv} is not null and ${messagingChannels.credentialsAuthTag} is not null)` }).from(messagingChannels)
      .where(and(eq(messagingChannels.organizationId, organizationId), eq(messagingChannels.businessLineId, businessLineId), inArray(messagingChannels.id, channelIds)));
    const profileIds = channels.flatMap((channel) => channel.profileId ? [channel.profileId] : []);
    const readyProfiles = profileIds.length ? await database.select({ id: assistantProfiles.id }).from(assistantProfiles)
      .where(and(eq(assistantProfiles.organizationId, organizationId), eq(assistantProfiles.businessLineId, businessLineId), eq(assistantProfiles.direction, 'outbound'), or(eq(assistantProfiles.agentType, CAMPAIGN_REQUIRED_AGENT_TYPE), isNull(assistantProfiles.agentType)), eq(assistantProfiles.enabled, true), inArray(assistantProfiles.id, profileIds))) : [];
    const readyProfileIds = new Set(readyProfiles.map((profile) => profile.id));
    return channels.some((channel) => channel.isActive && channel.configured && channel.operationMode !== 'inbound' && (channel.profileId ? readyProfileIds.has(channel.profileId) : legacyAgentReady));
  }

  async selectedChannels(input: CampaignSelectedChannelsRepositoryDto): Promise<CampaignSelectedChannelDto[] | null> {
    const [draft] = await database.select({ channelId: campaignDrafts.channelId, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId))).limit(1);
    if (!draft || !draft.businessLineId) return null;
    const rows = await database.select({ id: messagingChannels.id, businessLineId: messagingChannels.businessLineId, provider: messagingChannels.provider, active: messagingChannels.isActive, configured: sql<boolean>`(${messagingChannels.credentialsCiphertext} is not null and ${messagingChannels.credentialsIv} is not null and ${messagingChannels.credentialsAuthTag} is not null)`, operationMode: messagingChannels.operationMode }).from(campaignDraftChannels)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDraftChannels.channelId), eq(messagingChannels.organizationId, campaignDraftChannels.organizationId)))
      .where(and(eq(campaignDraftChannels.organizationId, input.organizationId), eq(campaignDraftChannels.campaignDraftId, input.campaignDraftId))).orderBy(campaignDraftChannels.position);
    if (rows.length) {
      if (rows.some((row) => row.businessLineId !== draft.businessLineId)) return null;
      return rows.map((row) => new CampaignSelectedChannelDto(row.id, channelProviderSchema.parse(row.provider), row.active, row.configured, channelOperationModeSchema.parse(row.operationMode)));
    }
    const [primary] = await database.select({ id: messagingChannels.id, businessLineId: messagingChannels.businessLineId, provider: messagingChannels.provider, active: messagingChannels.isActive, configured: sql<boolean>`(${messagingChannels.credentialsCiphertext} is not null and ${messagingChannels.credentialsIv} is not null and ${messagingChannels.credentialsAuthTag} is not null)`, operationMode: messagingChannels.operationMode }).from(messagingChannels)
      .where(and(eq(messagingChannels.id, draft.channelId), eq(messagingChannels.organizationId, input.organizationId))).limit(1);
    return primary && primary.businessLineId === draft.businessLineId ? [new CampaignSelectedChannelDto(primary.id, channelProviderSchema.parse(primary.provider), primary.active, primary.configured, channelOperationModeSchema.parse(primary.operationMode))] : null;
  }
  async listDeliveryReview(input: CampaignDeliveryReviewRepositoryDto): Promise<CampaignDeliveryReviewPageDto> {
    const where = and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed), eq(outboxEvents.lastErrorCode, CAMPAIGN_OUTREACH_REVIEW_CODE), campaignLineAccessCondition(input.access));
    const [summary] = await database.select({ total: count() }).from(outboxEvents)
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.organizationId, outboxEvents.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId))).where(where);
    const rows = await database.select({ outboxEventId: outboxEvents.id, campaignDraftId: campaignDrafts.id, campaignName: campaignDrafts.name, leadId: leads.id, accountName: accounts.name, contactName: people.name, phone: people.phone, deliveryState: messages.deliveryState, lastErrorCode: outboxEvents.lastErrorCode, attempts: outboxEvents.attempts, createdAt: outboxEvents.createdAt })
      .from(outboxEvents)
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.organizationId, outboxEvents.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .leftJoin(leads, and(sql`${leads.id}::text = ${outboxEvents.payload}->>'leadId'`, eq(leads.organizationId, outboxEvents.organizationId), eq(leads.businessLineId, messagingChannels.businessLineId)))
      .leftJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
      .leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
      .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
      .leftJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${campaignDrafts.id}::text || ':' || ${leads.id}::text`))
      .where(where).orderBy(desc(outboxEvents.createdAt), desc(outboxEvents.id)).limit(input.limit).offset(input.offset);
    const total = summary?.total ?? 0;
    return new CampaignDeliveryReviewPageDto(rows.map((row) => new CampaignDeliveryReviewItemDto(row.outboxEventId, row.campaignDraftId, row.campaignName, row.leadId ?? '', row.accountName ?? '', row.contactName, row.phone, row.deliveryState, row.lastErrorCode, Number(row.attempts), row.createdAt.toISOString())), { limit: input.limit, offset: input.offset, total, hasNextPage: input.offset + rows.length < total });
  }

  async performance(input: CampaignPerformanceRepositoryDto): Promise<CampaignPerformanceDto | null> {
    const [draft] = await database.select({ id: campaignDrafts.id, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), campaignLineAccessCondition(input.access))).limit(1);
    if (!draft || !draft.businessLineId) return null;
    const rows = await database.select({
      channelId: messagingChannels.id,
      channelLabel: sql<string>`${messagingChannels.displayName} || ' · ' || ${messagingChannels.phoneNumber}`,
      total: sql<number>`count(*)::int`,
      queued: sql<number>`count(*) filter (where ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.pending})::int`,
      processing: sql<number>`count(*) filter (where ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.processing})::int`,
      sent: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}))::int`,
      delivered: sql<number>`count(*) filter (where ${messages.deliveryState} in (${deliveredStateSql}))::int`,
      replied: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and exists (select 1 from ${messages} inbound where inbound.organization_id = ${outboxEvents.organizationId} and inbound.conversation_id = ${messages.conversationId} and inbound.direction = 'inbound' and inbound.occurred_at > ${messages.occurredAt}))::int`,
      meetings: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and ${opportunities.createdAt} > ${messages.occurredAt} and exists (select 1 from ${activities} meeting where meeting.organization_id = ${opportunities.organizationId} and meeting.opportunity_id = ${opportunities.id} and meeting.type = ${CAMPAIGN_MEETING_ACTIVITY_TYPE} and meeting.occurred_at > ${messages.occurredAt}))::int`,
      opportunitiesCreated: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and ${opportunities.createdAt} > ${messages.occurredAt})::int`,
      won: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and ${opportunities.createdAt} > ${messages.occurredAt} and ${opportunities.stage} = ${CAMPAIGN_WON_OPPORTUNITY_STAGE})::int`,
      needsReview: sql<number>`count(*) filter (where ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.failed})::int`,
    }).from(outboxEvents)
      .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
      .leftJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${input.campaignDraftId} || ':' || (${outboxEvents.payload}->>'leadId')`))
      .leftJoin(opportunities, and(eq(opportunities.organizationId, outboxEvents.organizationId), sql`${opportunities.leadId}::text = ${outboxEvents.payload}->>'leadId'`))
      .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(messagingChannels.businessLineId, draft.businessLineId), campaignLineAccessCondition(input.access)))
      .groupBy(messagingChannels.id, messagingChannels.displayName, messagingChannels.phoneNumber)
      .orderBy(messagingChannels.displayName, messagingChannels.phoneNumber);
    const variantIndexExpression = sql<number>`(${outboxEvents.payload}->>'variantIndex')::int`;
    const variantRows = await database.select({
      variantIndex: variantIndexExpression,
      assigned: sql<number>`count(*)::int`,
      queued: sql<number>`count(*) filter (where ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.pending})::int`,
      processing: sql<number>`count(*) filter (where ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.processing})::int`,
      sent: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}))::int`,
      delivered: sql<number>`count(*) filter (where ${messages.deliveryState} in (${deliveredStateSql}))::int`,
      replied: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and exists (select 1 from ${messages} inbound where inbound.organization_id = ${outboxEvents.organizationId} and inbound.conversation_id = ${messages.conversationId} and inbound.direction = 'inbound' and inbound.occurred_at > ${messages.occurredAt}))::int`,
    }).from(outboxEvents)
      .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
      .leftJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${input.campaignDraftId} || ':' || (${outboxEvents.payload}->>'leadId')`))
      .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(messagingChannels.businessLineId, draft.businessLineId), sql`${outboxEvents.payload}->>'variantIndex' is not null`, campaignLineAccessCondition(input.access)))
      .groupBy(variantIndexExpression)
      .orderBy(variantIndexExpression);
    const sentDate = sql<string>`coalesce(${outboxEvents.payload}->'attributionSnapshot'->>'sentLocalDate', to_char(${outboxEvents.publishedAt} at time zone coalesce(${assistantProfiles.outreachTimeZone}, ${campaignDrafts.timeZone}), 'YYYY-MM-DD'))`;
    const dailyRows = await database.select({
      date: sentDate,
      sent: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}))::int`,
      delivered: sql<number>`count(*) filter (where ${messages.deliveryState} in (${deliveredStateSql}))::int`,
      replied: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and exists (select 1 from ${messages} inbound where inbound.organization_id = ${outboxEvents.organizationId} and inbound.conversation_id = ${messages.conversationId} and inbound.direction = 'inbound' and inbound.occurred_at > ${messages.occurredAt}))::int`,
      opportunitiesCreated: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and ${opportunities.createdAt} > ${messages.occurredAt})::int`,
      won: sql<number>`count(*) filter (where ${messages.deliveryState} in (${attributableDeliveryStateSql}) and ${opportunities.createdAt} > ${messages.occurredAt} and ${opportunities.stage} = ${CAMPAIGN_WON_OPPORTUNITY_STAGE})::int`,
    }).from(outboxEvents)
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
      .leftJoin(assistantProfiles, and(eq(assistantProfiles.organizationId, outboxEvents.organizationId), sql`${assistantProfiles.id}::text = ${outboxEvents.payload}->>'assistantProfileId'`, eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'outbound')))
      .leftJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${input.campaignDraftId} || ':' || (${outboxEvents.payload}->>'leadId')`))
      .leftJoin(opportunities, and(eq(opportunities.organizationId, outboxEvents.organizationId), sql`${opportunities.leadId}::text = ${outboxEvents.payload}->>'leadId'`))
      .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), isNotNull(outboxEvents.publishedAt), eq(messagingChannels.businessLineId, draft.businessLineId), campaignLineAccessCondition(input.access)))
      .groupBy(sentDate)
      .orderBy(sentDate);
    return new CampaignPerformanceDto(input.campaignDraftId, rows.reduce((sum, row) => sum + row.total, 0), rows.map((row) => new CampaignChannelPerformanceDto(row.channelId, row.channelLabel, row.queued, row.processing, row.sent, row.delivered, row.replied, row.meetings, row.opportunitiesCreated, row.won, row.needsReview)), variantRows.map((row) => new CampaignVariantPerformanceDto(row.variantIndex, row.assigned, row.queued, row.processing, row.sent, row.delivered, row.replied)), dailyRows.map((row) => new CampaignDailyPerformanceDto(row.date, row.sent, row.delivered, row.replied, row.opportunitiesCreated, row.won)));
  }

  async performanceLeads(input: CampaignLeadPerformanceRepositoryDto): Promise<CampaignLeadPerformancePageDto | null> {
    const [draft] = await database.select({ id: campaignDrafts.id, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), campaignLineAccessCondition(input.access))).limit(1);
    if (!draft || !draft.businessLineId) return null;
    const where = and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(messagingChannels.businessLineId, draft.businessLineId), eq(leads.businessLineId, draft.businessLineId), campaignLineAccessCondition(input.access));
    const [[summary], rows] = await Promise.all([
      database.select({ total: count() }).from(outboxEvents)
        .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
        .innerJoin(leads, and(sql`${leads.id}::text = ${outboxEvents.payload}->>'leadId'`, eq(leads.organizationId, outboxEvents.organizationId))).where(where),
      database.select({ leadId: leads.id, accountName: accounts.name, contactName: people.name, phone: people.phone, segmentName: sql<string | null>`coalesce(${outboxEvents.payload}->'attributionSnapshot'->>'segmentName', ${accountSegments.name})`, marketSegment: sql<string | null>`coalesce(${outboxEvents.payload}->'attributionSnapshot'->>'marketSegment', ${accounts.marketSegment}::text)`, city: sql<string | null>`coalesce(${outboxEvents.payload}->'attributionSnapshot'->>'city', ${accounts.addressCity})`, state: sql<string | null>`coalesce(${outboxEvents.payload}->'attributionSnapshot'->>'state', ${accounts.addressState})`, variantIndex: sql<number | null>`nullif(${outboxEvents.payload}->>'variantIndex', '')::int`, firstMessageText: sql<string | null>`${outboxEvents.payload}->>'bodyText'`, sentAt: outboxEvents.publishedAt, channelId: sql<string>`${outboxEvents.payload}->>'channelId'`, channelDisplayName: sql<string>`coalesce(${outboxEvents.payload}->>'channelDisplayName', ${messagingChannels.displayName})`, channelPhoneNumber: sql<string>`coalesce(${outboxEvents.payload}->>'channelPhoneNumber', ${messagingChannels.phoneNumber})`, outboxStatus: outboxEvents.status, deliveryState: messages.deliveryState, replied: sql<boolean>`${messages.deliveryState} in (${attributableDeliveryStateSql}) and exists (select 1 from ${messages} inbound where inbound.organization_id = ${outboxEvents.organizationId} and inbound.conversation_id = ${messages.conversationId} and inbound.direction = 'inbound' and inbound.occurred_at > ${messages.occurredAt})`, conversationId: conversations.id, opportunityStage: opportunities.stage, opportunityStageLabel: pipelineStages.name, opportunityCreatedAfterCampaign: sql<boolean>`${messages.deliveryState} in (${attributableDeliveryStateSql}) and coalesce(${opportunities.createdAt} > ${messages.occurredAt}, false)`, meetingAfterCampaign: sql<boolean>`${messages.deliveryState} in (${attributableDeliveryStateSql}) and coalesce(${opportunities.createdAt} > ${messages.occurredAt}, false) and exists (select 1 from ${activities} meeting where meeting.organization_id = ${opportunities.organizationId} and meeting.opportunity_id = ${opportunities.id} and meeting.type = ${CAMPAIGN_MEETING_ACTIVITY_TYPE} and meeting.occurred_at > ${messages.occurredAt})`, wonAfterCampaign: sql<boolean>`${messages.deliveryState} in (${attributableDeliveryStateSql}) and coalesce(${opportunities.createdAt} > ${messages.occurredAt}, false) and ${opportunities.stage} = ${CAMPAIGN_WON_OPPORTUNITY_STAGE}` })
        .from(outboxEvents)
        .leftJoin(leads, and(sql`${leads.id}::text = ${outboxEvents.payload}->>'leadId'`, eq(leads.organizationId, outboxEvents.organizationId)))
        .leftJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .leftJoin(accountSegments, and(eq(accountSegments.id, accounts.segmentId), eq(accountSegments.organizationId, accounts.organizationId)))
        .leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
        .leftJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${input.campaignDraftId} || ':' || (${outboxEvents.payload}->>'leadId')`))
        .leftJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .leftJoin(opportunities, and(eq(opportunities.organizationId, leads.organizationId), eq(opportunities.leadId, leads.id)))
        .leftJoin(pipelineStages, and(eq(pipelineStages.organizationId, opportunities.organizationId), eq(pipelineStages.key, opportunities.pipelineStageKey)))
        .leftJoin(people, and(eq(people.organizationId, leads.organizationId), sql`${people.id} = coalesce(${conversations.personId}, ${leadContacts.personId})`))
      .leftJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
        .where(where).orderBy(desc(outboxEvents.createdAt), desc(outboxEvents.id)).limit(input.query.limit).offset(input.query.offset),
    ]);
    const total = summary?.total ?? 0;
    const data = rows.flatMap((row) => row.leadId && row.channelId ? [new CampaignLeadPerformanceItemDto(row.leadId, row.accountName ?? '', row.contactName, row.phone, row.channelId, `${row.channelDisplayName ?? ''} · ${row.channelPhoneNumber ?? ''}`.trim(), row.outboxStatus === CAMPAIGN_OUTBOX_STATUS.processing ? CAMPAIGN_OUTBOX_STATUS.pending : row.outboxStatus, row.outboxStatus === CAMPAIGN_OUTBOX_STATUS.processing, row.deliveryState, row.replied, row.conversationId, row.opportunityStage, row.opportunityStage === 'custom' ? row.opportunityStageLabel : null, row.opportunityCreatedAfterCampaign, row.meetingAfterCampaign, row.wonAfterCampaign, row.sentAt?.toISOString() ?? null, row.variantIndex, row.firstMessageText, row.segmentName, row.marketSegment, row.city, row.state)] : []);
    return new CampaignLeadPerformancePageDto(input.campaignDraftId, data, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + rows.length < total });
  }

  async pendingReplies(input: CampaignPendingRepliesRepositoryDto): Promise<CampaignPendingRepliesPageDto> {
    const replyQueueOwner = alias(authUser, 'campaign_reply_owner');
    const pendingInbound = sql`exists (
      select 1 from ${messages} pending_inbound
      where pending_inbound.organization_id = ${outboxEvents.organizationId}
        and pending_inbound.conversation_id = ${conversations.id}
        and pending_inbound.direction = 'inbound'
        and pending_inbound.occurred_at > ${messages.occurredAt}
        and not exists (
          select 1 from ${messages} later_outbound
          where later_outbound.organization_id = pending_inbound.organization_id
            and later_outbound.conversation_id = pending_inbound.conversation_id
            and later_outbound.direction = 'outbound'
            and later_outbound.created_at > pending_inbound.created_at
        )
    )`;
    const conditions = and(
      eq(outboxEvents.organizationId, input.organizationId),
      eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT),
      eq(campaignDrafts.id, outboxEvents.aggregateId),
      eq(leads.organizationId, input.organizationId),
      eq(leads.businessLineId, messagingChannels.businessLineId),
      inArray(conversations.status, CAMPAIGN_PENDING_REPLY_CONVERSATION_STATUSES),
      pendingInbound,
      campaignLineAccessCondition(input.access),
    );
    const [summary] = await database.select({ total: count() }).from(outboxEvents)
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
      .innerJoin(leads, and(eq(leads.organizationId, outboxEvents.organizationId), sql`${leads.id}::text = ${outboxEvents.payload}->>'leadId'`))
      .innerJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${outboxEvents.aggregateId} || ':' || (${outboxEvents.payload}->>'leadId')`, eq(messages.direction, 'outbound')))
      .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
      .where(conditions);
    const rows = await database.select({
      campaignDraftId: campaignDrafts.id,
      campaignName: campaignDrafts.name,
      leadId: leads.id,
      accountName: accounts.name,
      contactName: people.name,
      phone: people.phone,
      channelLabel: sql<string>`${messagingChannels.displayName} || ' · ' || ${messagingChannels.phoneNumber}`,
      conversationId: conversations.id,
      ownerName: replyQueueOwner.name,
      hasOpenTask: sql<boolean>`exists (select 1 from ${tasks} open_task where open_task.organization_id = ${leads.organizationId} and open_task.lead_id = ${leads.id} and open_task.status = 'open')`,
      replyPreview: sql<string | null>`(select nullif(left(coalesce(pending_inbound.body_text, pending_inbound.transcript_text, ''), 180), '') from ${messages} pending_inbound where pending_inbound.organization_id = ${outboxEvents.organizationId} and pending_inbound.conversation_id = ${conversations.id} and pending_inbound.direction = 'inbound' and pending_inbound.occurred_at > ${messages.occurredAt} and not exists (select 1 from ${messages} later_outbound where later_outbound.organization_id = pending_inbound.organization_id and later_outbound.conversation_id = pending_inbound.conversation_id and later_outbound.direction = 'outbound' and later_outbound.created_at > pending_inbound.created_at) order by pending_inbound.occurred_at desc, pending_inbound.created_at desc limit 1)`,
      repliedAt: sql<Date | null>`(select pending_inbound.occurred_at from ${messages} pending_inbound where pending_inbound.organization_id = ${outboxEvents.organizationId} and pending_inbound.conversation_id = ${conversations.id} and pending_inbound.direction = 'inbound' and pending_inbound.occurred_at > ${messages.occurredAt} and not exists (select 1 from ${messages} later_outbound where later_outbound.organization_id = pending_inbound.organization_id and later_outbound.conversation_id = pending_inbound.conversation_id and later_outbound.direction = 'outbound' and later_outbound.created_at > pending_inbound.created_at) order by pending_inbound.occurred_at desc, pending_inbound.created_at desc limit 1)`,
    }).from(outboxEvents)
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
      .innerJoin(leads, and(eq(leads.organizationId, outboxEvents.organizationId), sql`${leads.id}::text = ${outboxEvents.payload}->>'leadId'`))
      .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
      .innerJoin(messages, and(eq(messages.organizationId, outboxEvents.organizationId), sql`${messages.idempotencyKey} = ${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX} || ${outboxEvents.aggregateId} || ':' || (${outboxEvents.payload}->>'leadId')`, eq(messages.direction, 'outbound')))
      .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .leftJoin(replyQueueOwner, eq(replyQueueOwner.id, conversations.ownerUserId))
      .where(conditions)
      .orderBy(desc(sql`(select pending_inbound.occurred_at from ${messages} pending_inbound where pending_inbound.organization_id = ${outboxEvents.organizationId} and pending_inbound.conversation_id = ${conversations.id} and pending_inbound.direction = 'inbound' and pending_inbound.occurred_at > ${messages.occurredAt} order by pending_inbound.occurred_at desc, pending_inbound.created_at desc limit 1)`), desc(outboxEvents.id))
      .limit(input.query.limit).offset(input.query.offset);
    const data = rows.flatMap((row) => row.repliedAt ? [new CampaignPendingReplyDto(row.campaignDraftId, row.campaignName, row.leadId, row.accountName, row.contactName, row.phone, row.channelLabel, row.conversationId, row.ownerName, row.hasOpenTask, row.replyPreview, row.repliedAt.toISOString())] : []);
    const total = summary?.total ?? 0;
    return new CampaignPendingRepliesPageDto(data, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + data.length < total });
  }

  async confirmDelivery(input: CampaignDeliveryConfirmRepositoryDto): Promise<CampaignDeliveryConfirmDto | null> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.select({ id: outboxEvents.id, aggregateId: outboxEvents.aggregateId, businessLineId: messagingChannels.businessLineId, payload: outboxEvents.payload })
        .from(outboxEvents).innerJoin(campaignDrafts, and(eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.organizationId, outboxEvents.organizationId)))
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
        .where(and(eq(outboxEvents.id, input.outboxEventId), eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed), eq(outboxEvents.lastErrorCode, CAMPAIGN_OUTREACH_REVIEW_CODE), campaignLineAccessCondition(input.access))).for('update', { of: outboxEvents }).limit(1);
      if (!event || !event.businessLineId) return null;
      const parsedPayload = campaignDeliveryConfirmationPayloadSchema.safeParse(event.payload);
      if (!parsedPayload.success || parsedPayload.data.campaignDraftId !== event.aggregateId) return null;
      const payload = parsedPayload.data;
      const [lead] = await transaction.select({ id: leads.id }).from(leads).where(and(eq(leads.id, payload.leadId), eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, event.businessLineId))).limit(1);
      if (!lead) return null;
      const idempotencyKey = `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${payload.campaignDraftId}:${payload.leadId}`;
      const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, deliveryState: messages.deliveryState })
        .from(messages).where(and(eq(messages.organizationId, input.organizationId), eq(messages.idempotencyKey, idempotencyKey), eq(messages.direction, 'outbound'))).for('update').limit(1);
      if (!message || !['requested', 'unknown', 'failed', 'accepted', 'delivered', 'read'].includes(message.deliveryState)) return null;
      const now = new Date();
      const confirmedDeliveryState = ['accepted', 'delivered', 'read'].includes(message.deliveryState) ? message.deliveryState : 'accepted';
      await transaction.update(messages).set({ deliveryState: confirmedDeliveryState }).where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.published, publishedAt: now, lastErrorCode: null }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed)));
      const [updatedLead] = await transaction.update(leads).set({ status: LEAD_STATUS.contacting, lastContactedAt: now, updatedAt: now }).where(and(eq(leads.id, payload.leadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.queued))).returning({ id: leads.id });
      if (updatedLead) await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: updatedLead.id, fromStatus: LEAD_STATUS.queued, toStatus: LEAD_STATUS.contacting, changedByUserId: input.actorUserId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: CAMPAIGN_AUDIT.deliveryConfirmedSent, entityType: CAMPAIGN_AUDIT.entity, entityId: event.aggregateId, correlationId: input.correlationId, beforeState: { deliveryState: message.deliveryState }, afterState: { outboxEventId: event.id, leadId: payload.leadId, messageId: message.id, conversationId: message.conversationId, deliveryState: confirmedDeliveryState } });
      const [remaining] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.aggregateId, event.aggregateId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), inArray(outboxEvents.status, [CAMPAIGN_OUTBOX_STATUS.pending, CAMPAIGN_OUTBOX_STATUS.processing])));
      const [needsReview] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.aggregateId, event.aggregateId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed)));
      if ((remaining?.total ?? 0) === 0 && (needsReview?.total ?? 0) === 0) await transaction.update(campaignDrafts).set({ status: CAMPAIGN_DRAFT_STATUS.completed, updatedAt: now }).where(and(eq(campaignDrafts.id, event.aggregateId), eq(campaignDrafts.organizationId, input.organizationId), inArray(campaignDrafts.status, [CAMPAIGN_DRAFT_STATUS.active, CAMPAIGN_DRAFT_STATUS.paused])));
      return new CampaignDeliveryConfirmDto(event.id, CAMPAIGN_OUTBOX_STATUS.published);
    });
  }

  async retryDelivery(input: CampaignDeliveryRetryRepositoryDto): Promise<CampaignDeliveryRetryDto | null> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.select({ id: outboxEvents.id, aggregateId: outboxEvents.aggregateId, businessLineId: messagingChannels.businessLineId, payload: outboxEvents.payload })
        .from(outboxEvents).innerJoin(campaignDrafts, and(eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.organizationId, outboxEvents.organizationId)))
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
        .where(and(eq(outboxEvents.id, input.outboxEventId), eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed), eq(outboxEvents.lastErrorCode, CAMPAIGN_OUTREACH_REVIEW_CODE), campaignLineAccessCondition(input.access))).for('update', { of: outboxEvents }).limit(1);
      if (!event?.businessLineId) return null;
      const parsedPayload = campaignOutreachPayloadSchema.safeParse(event.payload);
      if (!parsedPayload.success || parsedPayload.data.organizationId !== input.organizationId || parsedPayload.data.campaignDraftId !== event.aggregateId) return null;
      const payload = parsedPayload.data;
      const [assignedChannel] = await transaction.select({ businessLineId: messagingChannels.businessLineId, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone }).from(messagingChannels)
        .where(and(eq(messagingChannels.id, payload.channelId), eq(messagingChannels.organizationId, input.organizationId))).for('share').limit(1);
      if (!assignedChannel || assignedChannel.businessLineId !== event.businessLineId) return null;
      const [lead] = await transaction.select({ id: leads.id }).from(leads).where(and(eq(leads.id, payload.leadId), eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, event.businessLineId))).limit(1);
      if (!lead) return null;
      const idempotencyKey = `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${payload.campaignDraftId}:${payload.leadId}`;
      const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt })
        .from(messages).where(and(eq(messages.organizationId, input.organizationId), eq(messages.idempotencyKey, idempotencyKey), eq(messages.direction, 'outbound'))).for('update').limit(1);
      if (message && !['requested', 'unknown', 'failed'].includes(message.deliveryState)) return null;
      if (message) {
        const [reply] = await transaction.select({ id: messages.id }).from(messages)
          .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, message.conversationId), eq(messages.direction, 'inbound'), sql`${messages.occurredAt} >= ${message.occurredAt}`)).limit(1);
        if (reply) return null;
      }
      const now = new Date();
      const reservedDate = getLocalCampaignDateTime(now, assignedChannel.dailyLimitTimeZone).date;
      if (message) await transaction.update(messages).set({ deliveryState: 'failed', externalMessageId: null })
        .where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.pending, availableAt: now, publishedAt: null, lastErrorCode: null, payload: sql`jsonb_set(jsonb_set(${outboxEvents.payload}, '{reservedDate}', to_jsonb(${reservedDate}::text), true), '{forceReschedule}', 'true'::jsonb, true)` })
        .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: CAMPAIGN_AUDIT.deliveryConfirmedNotSentRequeued, entityType: CAMPAIGN_AUDIT.entity, entityId: event.aggregateId, correlationId: input.correlationId, beforeState: { outboxEventId: event.id, deliveryState: message?.deliveryState ?? null }, afterState: { outboxEventId: event.id, leadId: payload.leadId, messageId: message?.id ?? null, status: CAMPAIGN_OUTBOX_STATUS.pending } });
      return new CampaignDeliveryRetryDto(event.id, CAMPAIGN_OUTBOX_STATUS.pending);
    });
  }

  async companyNamesForStart(input: CampaignStartCompanyNamesRepositoryDto): Promise<{ status: typeof campaignDrafts.$inferSelect.status; names: Array<{ leadId: string; accountName: string }> } | null> {
    const [draft] = await database.select({ id: campaignDrafts.id, status: campaignDrafts.status, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), campaignLineAccessCondition(input.access))).limit(1);
    if (!draft?.businessLineId) return null;
    const names = await database.select({ leadId: leads.id, accountName: accounts.name }).from(campaignDraftAudiences)
      .innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId)))
      .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
      .where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId)))
      .orderBy(leads.createdAt, leads.id);
    return { status: draft.status, names };
  }

  async start(input: CampaignStartRepositoryDto): Promise<CampaignStartResultDto | 'not_found' | 'already_started' | 'not_ready' | 'ineligible' | 'quota_exceeded'> {
    return database.transaction(async (transaction) => {
      const [draft] = await transaction.select({ id: campaignDrafts.id, channelId: campaignDrafts.channelId, businessLineId: messagingChannels.businessLineId, businessLineName: businessLines.name, businessLineStatus: businessLines.status, name: campaignDrafts.name, openingMessage: campaignDrafts.openingMessage, windowStart: campaignDrafts.windowStart, windowEnd: campaignDrafts.windowEnd, timeZone: campaignDrafts.timeZone, dailyMessageLimit: campaignDrafts.dailyMessageLimit, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds, allowSaturday: campaignDrafts.allowSaturday, allowSunday: campaignDrafts.allowSunday, respectHolidayCalendar: campaignDrafts.respectHolidayCalendar, status: campaignDrafts.status })
        .from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId))).leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId))).where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), campaignLineAccessCondition(input.access))).for('update', { of: campaignDrafts }).limit(1);
      if (!draft) return 'not_found';
      if (!draft.businessLineId) return 'not_ready';
      if (draft.businessLineId && draft.businessLineStatus !== 'active') return 'not_ready';
      if (draft.status !== CAMPAIGN_DRAFT_STATUS.draft) return 'already_started';

      const linkedChannels = await transaction.select({ channelId: campaignDraftChannels.channelId }).from(campaignDraftChannels)
        .where(and(eq(campaignDraftChannels.organizationId, input.organizationId), eq(campaignDraftChannels.campaignDraftId, draft.id))).orderBy(campaignDraftChannels.position);
      const requestedChannelIds = linkedChannels.length ? linkedChannels.map((row) => row.channelId) : [draft.channelId];
      const lockedChannels = await transaction.select({ id: messagingChannels.id, businessLineId: messagingChannels.businessLineId, displayName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber, operationMode: messagingChannels.operationMode, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, isActive: messagingChannels.isActive, dailyMessageLimit: messagingChannels.dailyMessageLimit, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
        .from(messagingChannels).where(and(inArray(messagingChannels.id, requestedChannelIds), eq(messagingChannels.organizationId, input.organizationId))).orderBy(messagingChannels.id).for('update');
      if (lockedChannels.length !== requestedChannelIds.length) return 'not_ready';
      if (lockedChannels.some((channel) => channel.businessLineId !== draft.businessLineId)) return 'not_ready';
      let channels = lockedChannels.filter((channel) => input.availableChannelIds.includes(channel.id) && channel.isActive && channel.operationMode !== 'inbound' && channel.credentialsCiphertext && channel.credentialsIv && channel.credentialsAuthTag)
        .sort((left, right) => requestedChannelIds.indexOf(left.id) - requestedChannelIds.indexOf(right.id));
      if (channels.length === 0) return 'not_ready';
      const [agent] = await transaction.select({ enabled: agentSettings.enabled, systemPrompt: agentSettings.systemPrompt }).from(agentSettings)
        .where(and(eq(agentSettings.organizationId, input.organizationId), eq(agentSettings.agentKey, SDR_AGENT_KEY), draft.businessLineId ? or(eq(agentSettings.businessLineId, draft.businessLineId), isNull(agentSettings.businessLineId)) : isNull(agentSettings.businessLineId)))
        .orderBy(desc(sql`(${agentSettings.businessLineId} is not null)`)).limit(1);
      const profileIds = channels.flatMap((channel) => channel.outboundAssistantProfileId ? [channel.outboundAssistantProfileId] : []);
      const [actorUser] = await transaction.select({ name: authUser.name }).from(authUser).where(eq(authUser.id, input.actorUserId)).limit(1);
      const readyProfiles = profileIds.length ? await transaction.select({ id: assistantProfiles.id, variants: assistantProfiles.firstContactMessageVariants, updatedAt: assistantProfiles.updatedAt, windowStart: assistantProfiles.outreachWindowStart, windowEnd: assistantProfiles.outreachWindowEnd, timeZone: assistantProfiles.outreachTimeZone, dailyLimit: assistantProfiles.outreachDailyFirstContactLimit, allowSaturday: assistantProfiles.outreachAllowSaturday, allowSunday: assistantProfiles.outreachAllowSunday, respectHolidayCalendar: assistantProfiles.outreachRespectHolidayCalendar }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.organizationId, input.organizationId), eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'outbound'), or(eq(assistantProfiles.agentType, CAMPAIGN_REQUIRED_AGENT_TYPE), isNull(assistantProfiles.agentType)), eq(assistantProfiles.enabled, true), inArray(assistantProfiles.id, profileIds))).orderBy(assistantProfiles.id).for('update') : [];
      const readyProfileIds = new Set(readyProfiles.map((profile) => profile.id));
      const legacyAgentReady = Boolean(agent?.enabled && agent.systemPrompt.trim().length >= 100);
      channels = channels.filter((channel) => channel.outboundAssistantProfileId ? readyProfileIds.has(channel.outboundAssistantProfileId) : legacyAgentReady);
      if (channels.length === 0) return 'not_ready';

      const [audienceCount] = await transaction.select({ total: count() }).from(campaignDraftAudiences)
        .where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, draft.id)));
      if (!audienceCount?.total || audienceCount.total > CAMPAIGN_AUDIENCE_MAX_LEADS) return 'ineligible';

      await transaction.select({ id: leads.id }).from(campaignDraftAudiences)
        .innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId)))
        .where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, draft.id), eq(leads.businessLineId, draft.businessLineId)))
        .orderBy(leads.id).for('update', { of: leads });

      const candidates = await transaction.select({ leadId: leads.id, status: leads.status, accountId: leads.accountId, accountName: accounts.name, companyPhone: accounts.phone, primaryContactId: leadContacts.personId, personName: people.name, phone: people.phone, outreachDecision: leadContacts.outreachDecision,
        hasConversation: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), or(inArray(conversations.status, SDR_ACTIVE_CONVERSATION_STATUSES), eq(conversations.whatsappBlocked, true)))))}`,
        hasPriorCampaignOutreach: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), eq(conversations.origin, 'campaign'))))}`,
      })
        .from(campaignDraftAudiences).innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId)))
        .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
        .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
        .where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, draft.id), eq(leads.businessLineId, draft.businessLineId))).orderBy(leads.createdAt, leads.id).for('update', { of: leads });
      if (candidates.length !== audienceCount.total || candidates.some((candidate) => audienceBlockers({ ...candidate, phone: resolveRecipientPhone(candidate.phone, candidate.companyPhone) }, true, true).length > 0)) return 'ineligible';

      const now = new Date();
      const readyChannels: Array<{ id: string; displayName: string; phoneNumber: string; reservedDate: string; remaining: number }> = [];
      for (const channel of channels) {
        // Profile and channel schedules are enforced by the worker immediately before sending.
        const [usedMessages] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
          .where(and(eq(messages.organizationId, input.organizationId), eq(conversations.channelId, channel.id), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), sql`${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE}`, sql`(${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date`));
        const reservedDate = getLocalCampaignDateTime(now, channel.dailyLimitTimeZone).date;
        const [reservedMessages] = await transaction.select({ total: count() }).from(outboxEvents)
          .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active)))
          .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), sql`${outboxEvents.payload}->>'channelId' = ${channel.id}::text`, sql`${outboxEvents.payload}->>'reservedDate' = ${reservedDate}`));
        const remaining = Math.max(0, channel.dailyMessageLimit - (usedMessages?.total ?? 0) - (reservedMessages?.total ?? 0));
        readyChannels.push({ id: channel.id, displayName: channel.displayName, phoneNumber: channel.phoneNumber, reservedDate, remaining });
      }
      if (readyChannels.length === 0) return 'not_ready';
      const assignments: Array<{ leadId: string; channelId: string; channelDisplayName: string; channelPhoneNumber: string; reservedDate: string; variantIndex: number | null; bodyText: string }> = [];
      const variantsByProfile = new Map(readyProfiles.map((profile) => [profile.id, profile.variants]));
      const channelByLeadId = new Map<string, typeof readyChannels[number]>();
      const leadsByChannel = new Map<string, typeof candidates>();
      const channelAssignmentRemaining = new Map(readyChannels.map((channel) => [channel.id, channel.remaining]));
      let channelCursor = 0;
      for (const candidate of candidates) {
        let channel: typeof readyChannels[number] | undefined;
        for (let offset = 0; offset < readyChannels.length; offset += 1) {
          const index = (channelCursor + offset) % readyChannels.length;
          const possible = readyChannels[index];
          if ((channelAssignmentRemaining.get(possible.id) ?? 0) > 0) {
            channel = possible;
            channelCursor = (index + 1) % readyChannels.length;
            channelAssignmentRemaining.set(possible.id, (channelAssignmentRemaining.get(possible.id) ?? 0) - 1);
            break;
          }
        }
        // Once today's capacity is assigned, keep the remaining audience queued on a channel for a later day.
        if (!channel) {
          const index = channelCursor % readyChannels.length;
          channel = readyChannels[index];
          channelCursor = (index + 1) % readyChannels.length;
        }
        channelByLeadId.set(candidate.leadId, channel);
        leadsByChannel.set(channel.id, [...(leadsByChannel.get(channel.id) ?? []), candidate]);
      }
      const variantByLeadId = new Map<string, number | null>();
      for (const [channelId, channelCandidates] of leadsByChannel) {
        const profileId = lockedChannels.find((item) => item.id === channelId)?.outboundAssistantProfileId ?? null;
        const variants = profileId ? variantsByProfile.get(profileId) ?? [] : [];
        const randomizedCandidates = [...channelCandidates].sort((left, right) => {
          const leftKey = createHash('sha256').update(`${draft.id}:${left.leadId}`).digest('hex');
          const rightKey = createHash('sha256').update(`${draft.id}:${right.leadId}`).digest('hex');
          return leftKey.localeCompare(rightKey) || left.leadId.localeCompare(right.leadId);
        });
        randomizedCandidates.forEach((candidate, index) => variantByLeadId.set(candidate.leadId, variants.length ? index % variants.length : null));
      }
      const preparedCompanyNameByLeadId = new Map(input.preparedCompanyNames.map((entry) => [entry.leadId, entry]));
      for (const candidate of candidates) {
        const channel = channelByLeadId.get(candidate.leadId);
        if (!channel) return 'ineligible';
        const profileId = lockedChannels.find((item) => item.id === channel.id)?.outboundAssistantProfileId ?? null;
        const variants = profileId ? variantsByProfile.get(profileId) ?? [] : [];
        const variantIndex = variantByLeadId.get(candidate.leadId) ?? null;
        const preparedCompanyName = preparedCompanyNameByLeadId.get(candidate.leadId);
        const companyName = preparedCompanyName?.sourceName === candidate.accountName
          && preparedCompanyName.shortName.length < candidate.accountName.length
          && candidate.accountName.includes(preparedCompanyName.shortName)
          ? preparedCompanyName.shortName
          : candidate.accountName;
        const context = { firstName: candidate.personName, companyName, businessLine: draft.businessLineName ?? '', senderName: actorUser?.name ?? null };
        const selectedTemplate = variantIndex !== null && variants[variantIndex] ? variants[variantIndex] : draft.openingMessage;
        const bodyText = renderAssistantMessageTemplate(selectedTemplate, context) || renderAssistantMessageTemplate(draft.openingMessage, context);
        if (!bodyText || bodyText.length > CAMPAIGN_DRAFT_LIMITS.openingMessage) return 'ineligible';
        assignments.push({ leadId: candidate.leadId, channelId: channel.id, channelDisplayName: channel.displayName, channelPhoneNumber: channel.phoneNumber, reservedDate: channel.reservedDate, variantIndex, bodyText });
      }
      const profileById = new Map(readyProfiles.map((profile) => [profile.id, profile]));
      const [nationalNoSendDates, organizationNoSendDates] = await Promise.all([
        transaction.select({ date: campaignNationalHolidays.date }).from(campaignNationalHolidays).where(eq(campaignNationalHolidays.countryCode, 'BR')),
        transaction.select({ date: campaignNoSendDates.date }).from(campaignNoSendDates).where(eq(campaignNoSendDates.organizationId, input.organizationId)),
      ]);
      const blockedCalendarDates = new Set([...nationalNoSendDates, ...organizationNoSendDates].map((date) => date.date));
      const scheduledAtByLeadId = new Map<string, Date>();
      const scheduleVersionByProfileId = new Map<string, number>();
      const assignmentsByProfile = new Map<string, typeof assignments>();
      let remainingCampaignDailyLimit = draft.dailyMessageLimit;
      for (const assignment of assignments) {
        const profileId = lockedChannels.find((channel) => channel.id === assignment.channelId)?.outboundAssistantProfileId ?? `legacy:${assignment.channelId}`;
        assignmentsByProfile.set(profileId, [...(assignmentsByProfile.get(profileId) ?? []), assignment]);
      }
      for (const [profileId, profileAssignments] of assignmentsByProfile) {
        const realProfileId = profileId.startsWith('legacy:') ? null : profileId;
        const profile = realProfileId ? profileById.get(realProfileId) : undefined;
        const scheduleTimeZone = profile?.timeZone ?? draft.timeZone;
        const scheduleWindowStart = profile?.windowStart ?? draft.windowStart;
        const scheduleWindowEnd = profile?.windowEnd ?? draft.windowEnd;
        const scheduleDate = getLocalCampaignDateTime(now, scheduleTimeZone).date;
        const respectHolidayCalendar = profile?.respectHolidayCalendar ?? draft.respectHolidayCalendar;
        const firstAvailableDate = nextCampaignSendingDate({ date: scheduleDate, timeZone: scheduleTimeZone, allowSaturday: profile?.allowSaturday ?? draft.allowSaturday, allowSunday: profile?.allowSunday ?? draft.allowSunday, respectHolidayCalendar, blockedDates: blockedCalendarDates });
        const windowStartAt = campaignLocalTimeAsUtc(firstAvailableDate, scheduleWindowStart, scheduleTimeZone);
        const firstDayStartAt = firstAvailableDate === scheduleDate && now > windowStartAt ? now : windowStartAt;
        const firstDayEndAt = campaignLocalTimeAsUtc(firstAvailableDate, scheduleWindowEnd, scheduleTimeZone);
        const profileUsage = profile ? await transaction.select({ total: count() }).from(outboxEvents)
          .leftJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
          .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${outboxEvents.publishedAt} at time zone ${profile.timeZone})::date = ${scheduleDate}`), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active), sql`(${outboxEvents.availableAt} at time zone ${profile.timeZone})::date = ${scheduleDate}`)))) : [];
        const remainingForProfile = profile ? Math.max(0, profile.dailyLimit - (profileUsage[0]?.total ?? 0)) : draft.dailyMessageLimit;
        const channelRemaining = new Map(readyChannels.map((channel) => [channel.id, channel.remaining]));
        const randomizedAssignments = [...profileAssignments].sort((left, right) => {
          const leftKey = createHash('sha256').update(`${draft.id}:${profileId}:${scheduleDate}:${left.leadId}`).digest('hex');
          const rightKey = createHash('sha256').update(`${draft.id}:${profileId}:${scheduleDate}:${right.leadId}`).digest('hex');
          return leftKey.localeCompare(rightKey) || left.leadId.localeCompare(right.leadId);
        });
        const availableToday = Math.min(remainingForProfile, remainingCampaignDailyLimit, [...channelRemaining.values()].reduce((sum, remaining) => sum + remaining, 0));
        const todayAssignments: typeof assignments = [];
        for (const assignment of randomizedAssignments) {
          if (todayAssignments.length >= availableToday) break;
          const remaining = channelRemaining.get(assignment.channelId) ?? 0;
          if (remaining <= 0) continue;
          todayAssignments.push(assignment);
          channelRemaining.set(assignment.channelId, remaining - 1);
        }
        const times = randomizedOutreachTimes({ startAt: firstDayStartAt, endAt: firstDayEndAt, count: todayAssignments.length, minimumDelaySeconds: draft.minimumDelaySeconds });
        todayAssignments.slice(0, times.length).forEach((assignment, index) => scheduledAtByLeadId.set(assignment.leadId, times[index]));
        remainingCampaignDailyLimit = Math.max(0, remainingCampaignDailyLimit - Math.min(todayAssignments.length, times.length));
        const nextAvailableDate = nextCampaignSendingDate({ date: shiftCampaignDate(firstAvailableDate, 1), timeZone: scheduleTimeZone, allowSaturday: profile?.allowSaturday ?? draft.allowSaturday, allowSunday: profile?.allowSunday ?? draft.allowSunday, respectHolidayCalendar, blockedDates: blockedCalendarDates });
        const nextWindowStart = campaignLocalTimeAsUtc(nextAvailableDate, scheduleWindowStart, scheduleTimeZone);
        randomizedAssignments.filter((assignment) => !scheduledAtByLeadId.has(assignment.leadId)).forEach((assignment) => scheduledAtByLeadId.set(assignment.leadId, nextWindowStart));
        if (profile) scheduleVersionByProfileId.set(profile.id, profile.updatedAt.getTime());
      }
      const outboxRows = assignments.map((assignment) => {
        const channel = lockedChannels.find((item) => item.id === assignment.channelId);
        const profileId = channel?.outboundAssistantProfileId ?? null;
        const availableAt = scheduledAtByLeadId.get(assignment.leadId) ?? now;
        const scheduleTimeZone = profileId ? profileById.get(profileId)?.timeZone ?? draft.timeZone : draft.timeZone;
        return {
        organizationId: input.organizationId,
        eventType: CAMPAIGN_OUTREACH_EVENT,
        aggregateType: CAMPAIGN_AUDIT.entity,
        aggregateId: draft.id,
        idempotencyKey: `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${draft.id}:${assignment.leadId}`,
        payload: { organizationId: input.organizationId, actorUserId: input.actorUserId, campaignDraftId: draft.id, channelId: assignment.channelId, channelDisplayName: assignment.channelDisplayName, channelPhoneNumber: assignment.channelPhoneNumber, leadId: assignment.leadId, reservedDate: getLocalCampaignDateTime(availableAt, channel?.dailyLimitTimeZone ?? draft.timeZone).date, assistantProfileId: profileId, variantIndex: assignment.variantIndex, bodyText: assignment.bodyText, scheduleDate: getLocalCampaignDateTime(now, scheduleTimeZone).date, scheduleStartedAt: now.toISOString(), scheduleProfileVersion: profileId ? scheduleVersionByProfileId.get(profileId) ?? null : null },
        availableAt,
      };
      });
      await transaction.update(leads).set({ status: LEAD_STATUS.queued, updatedAt: now })
        .where(and(eq(leads.organizationId, input.organizationId), inArray(leads.id, assignments.map((assignment) => assignment.leadId)), eq(leads.status, LEAD_STATUS.ready)));
      await transaction.insert(leadStatusHistory).values(assignments.map((assignment) => ({ organizationId: input.organizationId, leadId: assignment.leadId, fromStatus: LEAD_STATUS.ready, toStatus: LEAD_STATUS.queued, changedByUserId: input.actorUserId })));
      await transaction.insert(outboxEvents).values(outboxRows).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
      await transaction.update(campaignDrafts).set({ status: CAMPAIGN_DRAFT_STATUS.active, updatedAt: now }).where(and(eq(campaignDrafts.id, draft.id), eq(campaignDrafts.organizationId, input.organizationId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.draft)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: CAMPAIGN_AUDIT.started, entityType: CAMPAIGN_AUDIT.entity, entityId: draft.id, correlationId: input.correlationId, afterState: { audienceCount: candidates.length, channelIds: readyChannels.map((channel) => channel.id), assignedByChannel: assignments.reduce<Record<string, number>>((totals, assignment) => ({ ...totals, [assignment.channelId]: (totals[assignment.channelId] ?? 0) + 1 }), {}), openingMessageLength: draft.openingMessage.length } });
      return new CampaignStartResultDto(draft.id, candidates.length, CAMPAIGN_DRAFT_STATUS.active);
    });
  }

  async changeStatus(input: CampaignStatusChangeRepositoryDto): Promise<CampaignStatusChangeDto | 'not_found' | 'invalid_state'> {
    return database.transaction(async (transaction) => {
      const [draft] = await transaction.select({ id: campaignDrafts.id, status: campaignDrafts.status }).from(campaignDrafts)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
        .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), campaignLineAccessCondition(input.access))).for('update', { of: campaignDrafts }).limit(1);
      if (!draft) return 'not_found';
      if (draft.status !== input.fromStatus) return 'invalid_state';
      const now = new Date();
      const [updated] = await transaction.update(campaignDrafts).set({ status: input.toStatus, updatedAt: now })
        .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), eq(campaignDrafts.status, input.fromStatus)))
        .returning({ id: campaignDrafts.id, status: campaignDrafts.status });
      if (!updated) return 'invalid_state';
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: input.toStatus === CAMPAIGN_DRAFT_STATUS.paused ? 'campaign.paused' : 'campaign.resumed', entityType: CAMPAIGN_AUDIT.entity, entityId: updated.id, correlationId: input.correlationId, beforeState: { status: input.fromStatus }, afterState: { status: updated.status } });
      if (input.toStatus === CAMPAIGN_DRAFT_STATUS.active) {
        await transaction.update(outboxEvents).set({ payload: sql`jsonb_set(${outboxEvents.payload}, '{forceReschedule}', 'true'::jsonb, true)` }).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.aggregateId, updated.id), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
      }
      return new CampaignStatusChangeDto(updated.id, updated.status);
    });
  }

  async prepareNextOutreach(): Promise<{ organizationId: string; actorUserId: string; actorCanManageAllLines: boolean; channelId: string; provider: 'evolution' | 'whatsapp_cloud_api'; providerChannelId: string; credentials: { ciphertext: string; iv: string; authTag: string }; recipientPhone: string; bodyText: string; messageId: string; conversationId: string; leadId: string; campaignDraftId: string } | null> {
    return database.transaction(async (transaction) => {
      await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE })
        .where(and(eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), sql`${outboxEvents.availableAt} <= now()`));
      const scheduleDateAtNow = sql`to_char(now() at time zone coalesce(${assistantProfiles.outreachTimeZone}, ${campaignDrafts.timeZone}), 'YYYY-MM-DD')`;
      const profileVersionAtNow = sql`floor(extract(epoch from ${assistantProfiles.updatedAt}) * 1000)::bigint::text`;
      const scheduleNeedsRefreshExpression = or(sql`${outboxEvents.payload}->>'forceReschedule' = 'true'`, sql`${outboxEvents.payload}->>'scheduleDate' is distinct from ${scheduleDateAtNow}`, sql`${assistantProfiles.id} is not null and ${outboxEvents.payload}->>'scheduleProfileVersion' is distinct from ${profileVersionAtNow}`);
      const [event] = await transaction.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload })
        .from(outboxEvents)
        .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
        .leftJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
        .leftJoin(assistantProfiles, and(eq(assistantProfiles.organizationId, outboxEvents.organizationId), eq(assistantProfiles.id, messagingChannels.outboundAssistantProfileId), eq(assistantProfiles.businessLineId, messagingChannels.businessLineId), eq(assistantProfiles.direction, 'outbound')))
        .where(and(eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), or(sql`${outboxEvents.availableAt} <= now()`, and(eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active), scheduleNeedsRefreshExpression))))
        .orderBy(outboxEvents.availableAt, outboxEvents.createdAt).for('update', { of: outboxEvents, skipLocked: true }).limit(1);
      if (!event) return null;
      const parsedPayload = campaignOutreachPayloadSchema.safeParse(event.payload);
      if (!parsedPayload.success || parsedPayload.data.organizationId !== event.organizationId) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const { actorUserId, campaignDraftId, channelId, leadId } = parsedPayload.data;
      const bodyText = parsedPayload.data.bodyText ?? '';
      const [draft] = await transaction.select({ openingMessage: campaignDrafts.openingMessage, windowStart: campaignDrafts.windowStart, windowEnd: campaignDrafts.windowEnd, timeZone: campaignDrafts.timeZone, dailyMessageLimit: campaignDrafts.dailyMessageLimit, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds, allowSaturday: campaignDrafts.allowSaturday, allowSunday: campaignDrafts.allowSunday, respectHolidayCalendar: campaignDrafts.respectHolidayCalendar, status: campaignDrafts.status, businessLineId: messagingChannels.businessLineId, businessLineStatus: businessLines.status })
        .from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId))).leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(campaignDrafts.id, campaignDraftId), eq(campaignDrafts.organizationId, event.organizationId))).for('update', { of: campaignDrafts }).limit(1);
      if (!draft) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const outreachBodyText = bodyText || draft.openingMessage;
      if (!draft.businessLineId) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      if (draft.status === CAMPAIGN_DRAFT_STATUS.paused) {
        await transaction.update(outboxEvents).set({ availableAt: new Date(Date.now() + 60_000) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      if (draft.businessLineId && draft.businessLineStatus !== 'active') {
        await transaction.update(outboxEvents).set({ availableAt: new Date(Date.now() + 60_000) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      if (draft.status !== CAMPAIGN_DRAFT_STATUS.active) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [channel] = await transaction.select({ id: messagingChannels.id, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, campaignReplyAssistantProfileId: messagingChannels.campaignReplyAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, dailyMessageLimit: messagingChannels.dailyMessageLimit, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone, isActive: messagingChannels.isActive, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
        .from(messagingChannels).where(and(eq(messagingChannels.id, channelId), eq(messagingChannels.organizationId, event.organizationId))).for('update').limit(1);
      if (channel && !channel.isActive) {
        await transaction.update(outboxEvents).set({ availableAt: new Date(Date.now() + CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
        return null;
      }
      if (channel && parsedPayload.data.assistantProfileId !== (channel.outboundAssistantProfileId ?? null)) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [actor] = await transaction.select({ role: authMember.role }).from(authMember)
        .where(and(eq(authMember.organizationId, event.organizationId), eq(authMember.userId, actorUserId))).limit(1);
      const actorCanManageAll = actor ? hasOrganizationRole(actor.role, ORGANIZATION_MANAGEMENT_ROLES) : false;
      const actorHasLineMembership = actorCanManageAll || (await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
        .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
        .where(and(eq(businessLineMembers.organizationId, event.organizationId), eq(businessLineMembers.businessLineId, draft.businessLineId), eq(authMember.userId, actorUserId))).limit(1)).length > 0;
      const actorAuthorized = Boolean(actor && hasOrganizationRole(actor.role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES) && actorHasLineMembership);
      const [profile] = channel?.outboundAssistantProfileId ? await transaction.select({ id: assistantProfiles.id, updatedAt: assistantProfiles.updatedAt, agentType: assistantProfiles.agentType, enabled: assistantProfiles.enabled, systemPrompt: assistantProfiles.systemPrompt, windowStart: assistantProfiles.outreachWindowStart, windowEnd: assistantProfiles.outreachWindowEnd, timeZone: assistantProfiles.outreachTimeZone, dailyLimit: assistantProfiles.outreachDailyFirstContactLimit, allowSaturday: assistantProfiles.outreachAllowSaturday, allowSunday: assistantProfiles.outreachAllowSunday, respectHolidayCalendar: assistantProfiles.outreachRespectHolidayCalendar }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.id, channel.outboundAssistantProfileId), eq(assistantProfiles.organizationId, event.organizationId), eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'outbound'))).for('update').limit(1) : [];
      const [agent] = !channel?.outboundAssistantProfileId ? await transaction.select({ enabled: agentSettings.enabled, systemPrompt: agentSettings.systemPrompt }).from(agentSettings)
        .where(and(eq(agentSettings.organizationId, event.organizationId), eq(agentSettings.agentKey, SDR_AGENT_KEY), or(eq(agentSettings.businessLineId, draft.businessLineId), isNull(agentSettings.businessLineId))))
        .orderBy(desc(sql`(${agentSettings.businessLineId} is not null)`)).limit(1) : [];
      const assistantReady = channel?.outboundAssistantProfileId ? Boolean((profile?.agentType === CAMPAIGN_REQUIRED_AGENT_TYPE || profile?.agentType === null) && profile.enabled) : Boolean(agent?.enabled && agent.systemPrompt.trim().length >= 100);
      if ((channel?.outboundAssistantProfileId && profile && !profile.enabled) || (!channel?.outboundAssistantProfileId && agent && !agent.enabled)) {
        const { forceReschedule: _forceReschedule, ...deferredPayload } = parsedPayload.data;
        const scheduleTimeZone = profile?.timeZone ?? draft.timeZone;
        await transaction.update(outboxEvents).set({
          availableAt: new Date(Date.now() + CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS),
          payload: { ...deferredPayload, scheduleDate: getLocalCampaignDateTime(new Date(), scheduleTimeZone).date, scheduleProfileVersion: profile?.updatedAt.getTime() ?? null },
        }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
        return null;
      }
      const externalConversationId = `campaign:${campaignDraftId}:${leadId}`;
      await transaction.select({ id: leads.id }).from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, event.organizationId), eq(leads.businessLineId, draft.businessLineId)))
        .for('update').limit(1);
      const [candidate] = await transaction.select({ leadId: leads.id, status: leads.status, accountId: leads.accountId, companyPhone: accounts.phone, opportunityId: opportunities.id, primaryContactId: leadContacts.personId, phone: people.phone, outreachDecision: leadContacts.outreachDecision,
        hasConversation: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, event.organizationId), eq(conversations.personId, leadContacts.personId), or(ne(conversations.channelId, channelId), ne(conversations.externalConversationId, externalConversationId)), or(inArray(conversations.status, SDR_ACTIVE_CONVERSATION_STATUSES), eq(conversations.whatsappBlocked, true)))))}`,
        hasPriorCampaignOutreach: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, event.organizationId), eq(conversations.personId, leadContacts.personId), eq(conversations.origin, 'campaign'), ne(conversations.externalConversationId, externalConversationId))))}`,
        campaignConversationReplied: sql<boolean>`${exists(transaction.select({ id: messages.id }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId))).where(and(eq(messages.organizationId, event.organizationId), eq(conversations.externalConversationId, externalConversationId), eq(messages.direction, 'inbound'))))}` })
        .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).leftJoin(opportunities, and(eq(opportunities.leadId, leads.id), eq(opportunities.organizationId, leads.organizationId))).leftJoin(leadContacts, and(eq(leadContacts.leadId, leads.id), eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.isPrimary, true)))
        .leftJoin(people, and(eq(people.id, leadContacts.personId), eq(people.organizationId, leads.organizationId)))
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, event.organizationId), eq(leads.businessLineId, draft.businessLineId), exists(transaction.select({ leadId: campaignDraftAudiences.leadId }).from(campaignDraftAudiences).where(and(eq(campaignDraftAudiences.organizationId, event.organizationId), eq(campaignDraftAudiences.campaignDraftId, campaignDraftId), eq(campaignDraftAudiences.leadId, leads.id)))))).limit(1);
      if (!draft || !channel?.isActive || channel.operationMode === 'inbound' || channel.businessLineId !== draft.businessLineId || !actorAuthorized || !channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag || !assistantReady || !candidate || candidate.campaignConversationReplied || audienceBlockers({ ...candidate, phone: resolveRecipientPhone(candidate.phone, candidate.companyPhone) }, true, true, LEAD_STATUS.queued).length > 0) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const recipientPhone = resolveRecipientPhone(candidate.phone, candidate.companyPhone);
      const contactId = candidate.primaryContactId;
      if (!recipientPhone || !contactId) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const now = new Date();
      const local = getLocalCampaignDateTime(now, profile?.timeZone ?? draft.timeZone);
      const channelLocal = getLocalCampaignDateTime(now, channel.dailyLimitTimeZone);
      const channelHours = await transaction.select({ dayOfWeek: channelBusinessHours.dayOfWeek, startTime: channelBusinessHours.startTime, endTime: channelBusinessHours.endTime }).from(channelBusinessHours)
        .where(and(eq(channelBusinessHours.organizationId, event.organizationId), eq(channelBusinessHours.channelId, channelId)));
      const channelIsOpen = isWithinBusinessHours({ timeZone: channel.dailyLimitTimeZone, businessHours: channelHours, at: now });
      const [nationalHoliday] = await transaction.select({ id: campaignNationalHolidays.id }).from(campaignNationalHolidays).where(and(eq(campaignNationalHolidays.countryCode, 'BR'), eq(campaignNationalHolidays.date, local.date))).limit(1);
      const [organizationNoSendDate] = await transaction.select({ id: campaignNoSendDates.id }).from(campaignNoSendDates).where(and(eq(campaignNoSendDates.organizationId, event.organizationId), eq(campaignNoSendDates.date, local.date))).limit(1);
      const [used] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, event.organizationId), eq(conversations.channelId, channelId), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), sql`${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE}`, sql`(${messages.occurredAt} at time zone ${channel.dailyLimitTimeZone})::date = ${channelLocal.date}`));
      const [profileUsage] = profile ? await transaction.select({ total: count() }).from(outboxEvents)
        .leftJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
        .where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${outboxEvents.publishedAt} at time zone ${profile.timeZone})::date = ${local.date}`), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), ne(outboxEvents.aggregateId, campaignDraftId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active), sql`(${outboxEvents.availableAt} at time zone ${profile.timeZone})::date = ${local.date}`)))) : [];
      const [campaignUsage] = await transaction.select({ total: count() }).from(outboxEvents)
        .where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, campaignDraftId), or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${outboxEvents.publishedAt} at time zone ${profile?.timeZone ?? draft.timeZone})::date = ${local.date}`))));
      const profileVersion = profile?.updatedAt.getTime() ?? null;
      const scheduleNeedsRefresh = parsedPayload.data.forceReschedule === true || parsedPayload.data.scheduleDate !== local.date || (profile && parsedPayload.data.scheduleProfileVersion !== profileVersion);
      if (scheduleNeedsRefresh) {
        const pendingRows = await transaction.select({ id: outboxEvents.id, payload: outboxEvents.payload, channelId: messagingChannels.id, channelDailyLimit: messagingChannels.dailyMessageLimit, channelTimeZone: messagingChannels.dailyLimitTimeZone })
          .from(outboxEvents)
          .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active)))
          .innerJoin(messagingChannels, and(eq(messagingChannels.organizationId, outboxEvents.organizationId), sql`${messagingChannels.id}::text = ${outboxEvents.payload}->>'channelId'`))
          .where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, campaignDraftId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), profile ? sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text` : sql`${outboxEvents.payload}->>'assistantProfileId' is null and ${outboxEvents.payload}->>'channelId' = ${channelId}`));
        const channelUsageById = new Map<string, number>();
        const channelLimitById = new Map<string, number>();
        for (const pendingRow of pendingRows) {
          if (channelUsageById.has(pendingRow.channelId)) continue;
          const channelLocalDate = getLocalCampaignDateTime(now, pendingRow.channelTimeZone).date;
          const [channelUsage] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
            .where(and(eq(messages.organizationId, event.organizationId), eq(conversations.channelId, pendingRow.channelId), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), sql`${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE}`, sql`(${messages.occurredAt} at time zone ${pendingRow.channelTimeZone})::date = ${channelLocalDate}`));
          const [otherCampaignReservations] = await transaction.select({ total: count() }).from(outboxEvents)
            .innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active)))
            .where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), ne(outboxEvents.aggregateId, campaignDraftId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), sql`${outboxEvents.payload}->>'channelId' = ${pendingRow.channelId}::text`, sql`(${outboxEvents.availableAt} at time zone ${pendingRow.channelTimeZone})::date = ${channelLocalDate}`));
          channelUsageById.set(pendingRow.channelId, (channelUsage?.total ?? 0) + (otherCampaignReservations?.total ?? 0));
          channelLimitById.set(pendingRow.channelId, pendingRow.channelDailyLimit);
        }
        const pendingByRandomOrder = pendingRows.flatMap((pendingRow) => {
          const parsed = campaignOutreachPayloadSchema.safeParse(pendingRow.payload);
          return parsed.success ? [{ ...pendingRow, parsed: parsed.data }] : [];
        }).sort((left, right) => {
          const leftKey = createHash('sha256').update(`${campaignDraftId}:${profile?.id ?? channelId}:${local.date}:${left.parsed.leadId}`).digest('hex');
          const rightKey = createHash('sha256').update(`${campaignDraftId}:${profile?.id ?? channelId}:${local.date}:${right.parsed.leadId}`).digest('hex');
          return leftKey.localeCompare(rightKey) || left.parsed.leadId.localeCompare(right.parsed.leadId);
        });
        const profileRemaining = profile ? Math.max(0, profile.dailyLimit - (profileUsage?.total ?? 0)) : draft.dailyMessageLimit;
        const campaignRemaining = Math.max(0, draft.dailyMessageLimit - (campaignUsage?.total ?? 0));
        const channelRemaining = [...channelUsageById.entries()].reduce((sum, [id, usedCount]) => sum + Math.max(0, (channelLimitById.get(id) ?? 0) - usedCount), 0);
        const todayCapacity = Math.min(pendingByRandomOrder.length, profileRemaining, campaignRemaining, channelRemaining);
        const todayRows: typeof pendingByRandomOrder = [];
        const channelRemainingById = new Map([...channelUsageById.entries()].map(([id, usedCount]) => [id, Math.max(0, (channelLimitById.get(id) ?? 0) - usedCount)]));
        for (const pendingRow of pendingByRandomOrder) {
          if (todayRows.length >= todayCapacity) break;
          const remaining = channelRemainingById.get(pendingRow.channelId) ?? 0;
          if (remaining <= 0) continue;
          todayRows.push(pendingRow);
          channelRemainingById.set(pendingRow.channelId, remaining - 1);
        }
        const scheduleTimeZone = profile?.timeZone ?? draft.timeZone;
        const scheduleWindowStart = profile?.windowStart ?? draft.windowStart;
        const scheduleWindowEnd = profile?.windowEnd ?? draft.windowEnd;
        const [nationalDates, organizationDates] = await Promise.all([
          transaction.select({ date: campaignNationalHolidays.date }).from(campaignNationalHolidays).where(eq(campaignNationalHolidays.countryCode, 'BR')),
          transaction.select({ date: campaignNoSendDates.date }).from(campaignNoSendDates).where(eq(campaignNoSendDates.organizationId, event.organizationId)),
        ]);
        const blockedDates = new Set([...nationalDates, ...organizationDates].map((holiday) => holiday.date));
        const respectHolidayCalendar = profile?.respectHolidayCalendar ?? draft.respectHolidayCalendar;
        const scheduleStartDate = nextCampaignSendingDate({ date: local.date, timeZone: scheduleTimeZone, allowSaturday: profile?.allowSaturday ?? draft.allowSaturday, allowSunday: profile?.allowSunday ?? draft.allowSunday, respectHolidayCalendar, blockedDates });
        const todayWindowStart = campaignLocalTimeAsUtc(scheduleStartDate, scheduleWindowStart, scheduleTimeZone);
        const startAt = scheduleStartDate === local.date && now > todayWindowStart ? now : todayWindowStart;
        const endAt = campaignLocalTimeAsUtc(scheduleStartDate, scheduleWindowEnd, scheduleTimeZone);
        const times = randomizedOutreachTimes({ startAt, endAt, count: todayRows.length, minimumDelaySeconds: draft.minimumDelaySeconds });
        const targetByEventId = new Map<string, Date>();
        todayRows.slice(0, times.length).forEach((pendingRow, index) => targetByEventId.set(pendingRow.id, times[index]));
        const nextScheduleDate = nextCampaignSendingDate({ date: shiftCampaignDate(scheduleStartDate, 1), timeZone: scheduleTimeZone, allowSaturday: profile?.allowSaturday ?? draft.allowSaturday, allowSunday: profile?.allowSunday ?? draft.allowSunday, respectHolidayCalendar, blockedDates });
        const nextDayAt = campaignLocalTimeAsUtc(nextScheduleDate, scheduleWindowStart, scheduleTimeZone);
        for (const pendingRow of pendingByRandomOrder) {
          const targetAt = targetByEventId.get(pendingRow.id) ?? nextDayAt;
          const { forceReschedule: _forceReschedule, sendStartedAt: _sendStartedAt, ...schedulePayload } = pendingRow.parsed;
          const updatedPayload = { ...schedulePayload, reservedDate: getLocalCampaignDateTime(targetAt, pendingRow.channelTimeZone).date, scheduleDate: local.date, scheduleStartedAt: startAt.toISOString(), scheduleProfileVersion: profileVersion };
          await transaction.update(outboxEvents).set({ availableAt: targetAt, payload: updatedPayload })
            .where(and(eq(outboxEvents.id, pendingRow.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
        }
        return null;
      }
      if (!isCampaignBusinessDay(now, profile?.timeZone ?? draft.timeZone, profile?.allowSaturday ?? draft.allowSaturday, profile?.allowSunday ?? draft.allowSunday) || !channelIsOpen || local.time < (profile?.windowStart ?? draft.windowStart) || local.time >= (profile?.windowEnd ?? draft.windowEnd) || ((profile?.respectHolidayCalendar ?? draft.respectHolidayCalendar) && (nationalHoliday || organizationNoSendDate)) || (used?.total ?? 0) >= channel.dailyMessageLimit || (profile && (profileUsage?.total ?? 0) >= profile.dailyLimit) || (campaignUsage?.total ?? 0) >= draft.dailyMessageLimit) {
        await transaction.update(outboxEvents).set({ availableAt: new Date(now.getTime() + 5 * 60_000) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const spacingScope = profile
        ? sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`
        : sql`${outboxEvents.payload}->>'assistantProfileId' is null and ${outboxEvents.payload}->>'channelId' = ${channelId}`;
      const [lastAttempt] = await transaction.select({ occurredAt: sql<Date | null>`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds })
        .from(outboxEvents).innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
        .where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), ne(outboxEvents.id, event.id), spacingScope, inArray(outboxEvents.status, [CAMPAIGN_OUTBOX_STATUS.processing, CAMPAIGN_OUTBOX_STATUS.published, CAMPAIGN_OUTBOX_STATUS.failed]), sql`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz) is not null`))
        .orderBy(desc(sql`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`)).limit(1);
      if (lastAttempt?.occurredAt) {
        const nextAllowedAt = new Date(lastAttempt.occurredAt.getTime() + Math.max(draft.minimumDelaySeconds, lastAttempt.minimumDelaySeconds) * 1000);
        if (nextAllowedAt > now) {
          await transaction.update(outboxEvents).set({ availableAt: nextAllowedAt }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
          return null;
        }
      }
      if (channel.provider !== 'evolution' && channel.provider !== 'whatsapp_cloud_api') {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      let [conversation] = await transaction.select({ id: conversations.id, origin: conversations.origin, channelId: conversations.channelId, personId: conversations.personId }).from(conversations)
        .where(and(eq(conversations.organizationId, event.organizationId), eq(conversations.provider, channel.provider), eq(conversations.externalConversationId, externalConversationId))).for('update').limit(1);
      if (conversation && (conversation.channelId !== channelId || conversation.personId !== contactId)) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const messageIdempotencyKey = `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${campaignDraftId}:${leadId}`;
      const [existingMessage] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, bodyText: messages.bodyText, deliveryState: messages.deliveryState }).from(messages)
        .where(and(eq(messages.organizationId, event.organizationId), eq(messages.idempotencyKey, messageIdempotencyKey), eq(messages.direction, 'outbound'))).for('update').limit(1);
      if (existingMessage && (!conversation || existingMessage.conversationId !== conversation.id || existingMessage.bodyText !== outreachBodyText || !['requested', 'unknown', 'failed'].includes(existingMessage.deliveryState))) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      if (!conversation) {
        const [campaignReplyProfile] = channel.campaignReplyAssistantProfileId ? await transaction.select({ enabled: assistantProfiles.enabled }).from(assistantProfiles)
          .where(and(eq(assistantProfiles.id, channel.campaignReplyAssistantProfileId), eq(assistantProfiles.organizationId, event.organizationId), eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'inbound'))).limit(1) : [];
        [conversation] = await transaction.insert(conversations).values({ organizationId: event.organizationId, provider: channel.provider, externalConversationId, origin: 'campaign', channelId, accountId: candidate.accountId, personId: contactId, opportunityId: candidate.opportunityId, status: 'open', automationMode: campaignReplyProfile?.enabled ? 'assistant' : 'paused', lastMessageAt: now })
          .returning({ id: conversations.id, origin: conversations.origin, channelId: conversations.channelId, personId: conversations.personId });
      } else {
        await transaction.update(conversations).set({ status: 'open', lastMessageAt: now }).where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, event.organizationId)));
      }
      if (!conversation) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: CAMPAIGN_OUTREACH_REVIEW_CODE }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [message] = existingMessage
        ? await transaction.update(messages).set({ deliveryState: 'requested', externalMessageId: null, occurredAt: now }).where(and(eq(messages.id, existingMessage.id), eq(messages.organizationId, event.organizationId))).returning({ id: messages.id })
        : await transaction.insert(messages).values({ organizationId: event.organizationId, conversationId: conversation.id, direction: 'outbound', actorType: 'assistant', bodyText: outreachBodyText, deliveryState: 'requested', idempotencyKey: messageIdempotencyKey, occurredAt: now }).returning({ id: messages.id });
      await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.processing, availableAt: new Date(now.getTime() + CAMPAIGN_OUTREACH_LEASE_SECONDS * 1000), attempts: sql`${outboxEvents.attempts}::int + 1`, lastErrorCode: null }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: event.organizationId, conversationId: conversation.id, occurredAt: now.toISOString() })})`);
      return { organizationId: event.organizationId, actorUserId, actorCanManageAllLines: actorCanManageAll, channelId, provider: channel.provider, providerChannelId: channel.providerChannelId, credentials: { ciphertext: channel.credentialsCiphertext, iv: channel.credentialsIv, authTag: channel.credentialsAuthTag }, recipientPhone, bodyText: outreachBodyText, messageId: message.id, conversationId: conversation.id, leadId, campaignDraftId };
    });
  }

  async deferOutreach(input: { organizationId: string; campaignDraftId: string; leadId: string }): Promise<void> {
    const idempotencyKey = `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${input.campaignDraftId}:${input.leadId}`;
    await database.update(outboxEvents).set({
      status: CAMPAIGN_OUTBOX_STATUS.pending,
      availableAt: new Date(Date.now() + CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS),
      attempts: sql`greatest(${outboxEvents.attempts}::int - 1, 0)`,
      payload: sql`(${outboxEvents.payload} - 'sendStartedAt')`,
      lastErrorCode: null,
    }).where(and(
      eq(outboxEvents.organizationId, input.organizationId),
      eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT),
      eq(outboxEvents.idempotencyKey, idempotencyKey),
      eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing),
    ));
  }

  async revalidateOutreachBeforeSend(input: { organizationId: string; actorUserId: string; channelId: string; leadId: string; campaignDraftId: string; recipientPhone: string }): Promise<'authorized' | 'deferred' | 'blocked'> {
    return database.transaction(async (transaction) => {
      const [draft] = await transaction.select({ status: campaignDrafts.status, businessLineId: messagingChannels.businessLineId, businessLineStatus: businessLines.status, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds, dailyMessageLimit: campaignDrafts.dailyMessageLimit, windowStart: campaignDrafts.windowStart, windowEnd: campaignDrafts.windowEnd, timeZone: campaignDrafts.timeZone, allowSaturday: campaignDrafts.allowSaturday, allowSunday: campaignDrafts.allowSunday, respectHolidayCalendar: campaignDrafts.respectHolidayCalendar })
        .from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId))).limit(1);
      if (!draft?.businessLineId) return 'blocked';
      const idempotencyKey = `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${input.campaignDraftId}:${input.leadId}`;
      const now = new Date();
      const deferUntil = async (availableAt: Date) => transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.pending, availableAt, attempts: sql`greatest(${outboxEvents.attempts}::int - 1, 0)`, payload: sql`(${outboxEvents.payload} - 'sendStartedAt')`, lastErrorCode: null })
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.idempotencyKey, idempotencyKey), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing)));
      const retryAt = new Date(now.getTime() + CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS);
      if (draft.status === CAMPAIGN_DRAFT_STATUS.paused || draft.businessLineStatus !== 'active') {
        await deferUntil(retryAt);
        return 'deferred';
      }
      if (draft.status !== CAMPAIGN_DRAFT_STATUS.active) return 'blocked';
      const [channel] = await transaction.select({ id: messagingChannels.id, operationMode: messagingChannels.operationMode, isActive: messagingChannels.isActive, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, dailyMessageLimit: messagingChannels.dailyMessageLimit, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone })
        .from(messagingChannels).where(and(eq(messagingChannels.id, input.channelId), eq(messagingChannels.organizationId, input.organizationId), eq(messagingChannels.businessLineId, draft.businessLineId))).for('update').limit(1);
      if (!channel || channel.operationMode === 'inbound') return 'blocked';
      if (!channel.isActive) {
        await deferUntil(retryAt);
        return 'deferred';
      }
      const [actor] = await transaction.select({ id: authMember.id, role: authMember.role }).from(authMember)
        .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, input.actorUserId))).limit(1);
      if (!actor || !hasOrganizationRole(actor.role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES)) return 'blocked';
      const actorCanManageAll = hasOrganizationRole(actor.role, ORGANIZATION_MANAGEMENT_ROLES);
      if (!actorCanManageAll && (await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
        .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, draft.businessLineId), eq(businessLineMembers.memberId, actor.id))).limit(1)).length === 0) return 'blocked';
      const [profile] = channel.outboundAssistantProfileId ? await transaction.select({ enabled: assistantProfiles.enabled, agentType: assistantProfiles.agentType, dailyLimit: assistantProfiles.outreachDailyFirstContactLimit, windowStart: assistantProfiles.outreachWindowStart, windowEnd: assistantProfiles.outreachWindowEnd, timeZone: assistantProfiles.outreachTimeZone, allowSaturday: assistantProfiles.outreachAllowSaturday, allowSunday: assistantProfiles.outreachAllowSunday, respectHolidayCalendar: assistantProfiles.outreachRespectHolidayCalendar }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.id, channel.outboundAssistantProfileId), eq(assistantProfiles.organizationId, input.organizationId), eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'outbound'))).for('update').limit(1) : [];
      const [agent] = !channel.outboundAssistantProfileId ? await transaction.select({ enabled: agentSettings.enabled, systemPrompt: agentSettings.systemPrompt }).from(agentSettings)
        .where(and(eq(agentSettings.organizationId, input.organizationId), eq(agentSettings.agentKey, SDR_AGENT_KEY), or(eq(agentSettings.businessLineId, draft.businessLineId), isNull(agentSettings.businessLineId))))
        .orderBy(desc(sql`(${agentSettings.businessLineId} is not null)`)).limit(1) : [];
      const assistantReady = channel.outboundAssistantProfileId
        ? Boolean(profile?.enabled && (profile.agentType === CAMPAIGN_REQUIRED_AGENT_TYPE || profile.agentType === null))
        : Boolean(agent?.enabled && agent.systemPrompt.trim().length >= 100);
      if (channel.outboundAssistantProfileId && profile && !profile.enabled) {
        await deferUntil(retryAt);
        return 'deferred';
      }
      if (!channel.outboundAssistantProfileId && agent && !agent.enabled) {
        await deferUntil(retryAt);
        return 'deferred';
      }
      if (!assistantReady) return 'blocked';
      const ownConversationId = `campaign:${input.campaignDraftId}:${input.leadId}`;
      const [candidate] = await transaction.select({ status: leads.status, primaryContactId: leadContacts.personId, phone: people.phone, companyPhone: accounts.phone, outreachDecision: leadContacts.outreachDecision,
        hasConversation: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), or(eq(conversations.whatsappBlocked, true), and(inArray(conversations.status, SDR_ACTIVE_CONVERSATION_STATUSES), ne(conversations.externalConversationId, ownConversationId))))))}`,
        hasPriorCampaignOutreach: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), eq(conversations.origin, 'campaign'), ne(conversations.externalConversationId, ownConversationId))))}`,
        hasInboundReply: sql<boolean>`${exists(transaction.select({ id: messages.id }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId))).where(and(eq(messages.organizationId, input.organizationId), eq(conversations.externalConversationId, ownConversationId), eq(messages.direction, 'inbound'))))}`,
      }).from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
        .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
        .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, draft.businessLineId), eq(leads.status, LEAD_STATUS.queued), exists(transaction.select({ leadId: campaignDraftAudiences.leadId }).from(campaignDraftAudiences).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(campaignDraftAudiences.leadId, leads.id)))))).limit(1);
      if (!candidate || resolveRecipientPhone(candidate.phone, candidate.companyPhone) !== input.recipientPhone || candidate.hasInboundReply || audienceBlockers({ ...candidate, phone: resolveRecipientPhone(candidate.phone, candidate.companyPhone) }, true, true, LEAD_STATUS.queued).length > 0) return 'blocked';
      const scheduleTimeZone = profile?.timeZone ?? draft.timeZone;
      const local = getLocalCampaignDateTime(now, scheduleTimeZone);
      const channelLocal = getLocalCampaignDateTime(now, channel.dailyLimitTimeZone);
      const windowStart = profile?.windowStart ?? draft.windowStart;
      const windowEnd = profile?.windowEnd ?? draft.windowEnd;
      const channelHours = await transaction.select({ dayOfWeek: channelBusinessHours.dayOfWeek, startTime: channelBusinessHours.startTime, endTime: channelBusinessHours.endTime }).from(channelBusinessHours)
        .where(and(eq(channelBusinessHours.organizationId, input.organizationId), eq(channelBusinessHours.channelId, input.channelId)));
      const [channelUsage] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), or(isNull(messages.idempotencyKey), ne(messages.idempotencyKey, idempotencyKey)), sql`${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE}`, sql`(${messages.occurredAt} at time zone ${channel.dailyLimitTimeZone})::date = ${channelLocal.date}`));
      const [profileUsage] = profile ? await transaction.select({ total: count() }).from(outboxEvents)
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${channel.outboundAssistantProfileId}::text`, or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${outboxEvents.publishedAt} at time zone ${profile.timeZone})::date = ${local.date}`)))) : [];
      const [campaignUsage] = await transaction.select({ total: count() }).from(outboxEvents)
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.aggregateId, input.campaignDraftId), or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${outboxEvents.publishedAt} at time zone ${scheduleTimeZone})::date = ${local.date}`))));
      const [nationalHoliday] = await transaction.select({ id: campaignNationalHolidays.id }).from(campaignNationalHolidays).where(and(eq(campaignNationalHolidays.countryCode, 'BR'), eq(campaignNationalHolidays.date, local.date))).limit(1);
      const [organizationNoSendDate] = await transaction.select({ id: campaignNoSendDates.id }).from(campaignNoSendDates).where(and(eq(campaignNoSendDates.organizationId, input.organizationId), eq(campaignNoSendDates.date, local.date))).limit(1);
      const campaignDailyLimit = Math.min(draft.dailyMessageLimit, profile?.dailyLimit ?? draft.dailyMessageLimit);
      const hasDailyCapacity = (channelUsage?.total ?? 0) < channel.dailyMessageLimit
        && Math.max(0, (profileUsage?.total ?? 0) - (profile ? 1 : 0)) < (profile?.dailyLimit ?? draft.dailyMessageLimit)
        && Math.max(0, (campaignUsage?.total ?? 0) - 1) < campaignDailyLimit;
      const isOpen = isCampaignBusinessDay(now, scheduleTimeZone, profile?.allowSaturday ?? draft.allowSaturday, profile?.allowSunday ?? draft.allowSunday)
        && isWithinBusinessHours({ timeZone: channel.dailyLimitTimeZone, businessHours: channelHours, at: now })
        && local.time >= windowStart && local.time < windowEnd
        && !((profile?.respectHolidayCalendar ?? draft.respectHolidayCalendar) && (nationalHoliday || organizationNoSendDate));
      if (!hasDailyCapacity || !isOpen) {
        await deferUntil(new Date(now.getTime() + CAMPAIGN_OUTREACH_PREFLIGHT_RETRY_DELAY_MS));
        return 'deferred';
      }
      const spacingScope = channel.outboundAssistantProfileId
        ? sql`${outboxEvents.payload}->>'assistantProfileId' = ${channel.outboundAssistantProfileId}::text`
        : sql`${outboxEvents.payload}->>'assistantProfileId' is null and ${outboxEvents.payload}->>'channelId' = ${input.channelId}`;
      const [lastAttempt] = await transaction.select({ occurredAt: sql<Date | null>`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds })
        .from(outboxEvents).innerJoin(campaignDrafts, and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId)))
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), ne(outboxEvents.idempotencyKey, idempotencyKey), spacingScope, inArray(outboxEvents.status, [CAMPAIGN_OUTBOX_STATUS.processing, CAMPAIGN_OUTBOX_STATUS.published, CAMPAIGN_OUTBOX_STATUS.failed]), sql`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz) is not null`))
        .orderBy(desc(sql`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`)).limit(1);
      if (lastAttempt?.occurredAt) {
        const nextAllowedAt = new Date(lastAttempt.occurredAt.getTime() + Math.max(draft.minimumDelaySeconds, lastAttempt.minimumDelaySeconds) * 1000);
        if (nextAllowedAt > now) {
          await deferUntil(nextAllowedAt);
          return 'deferred';
        }
      }
      const [message] = await transaction.update(messages).set({ occurredAt: now })
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.idempotencyKey, idempotencyKey), eq(messages.direction, 'outbound'), eq(messages.deliveryState, 'requested')))
        .returning({ id: messages.id });
      if (!message) return 'blocked';
      await transaction.update(outboxEvents).set({ payload: sql`jsonb_set(${outboxEvents.payload} - 'sendStartedAt', '{sendStartedAt}', to_jsonb(${now.toISOString()}::text), true)` })
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.idempotencyKey, idempotencyKey), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing)));
      return 'authorized';
    });
  }

  async finishOutreach(input: { organizationId: string; actorUserId: string; channelId: string; messageId: string; conversationId: string; leadId: string; campaignDraftId: string; deliveryState: 'accepted' | 'failed' | 'unknown'; externalMessageId: string | null }): Promise<void> {
    await database.transaction(async (transaction) => {
      const delivered = input.deliveryState === 'accepted';
      const [finishedEvent] = await transaction.update(outboxEvents).set({ status: delivered ? CAMPAIGN_OUTBOX_STATUS.published : CAMPAIGN_OUTBOX_STATUS.failed, publishedAt: delivered ? new Date() : null, lastErrorCode: delivered ? null : CAMPAIGN_OUTREACH_REVIEW_CODE })
        .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.idempotencyKey, `${CAMPAIGN_OUTREACH_IDEMPOTENCY_PREFIX}${input.campaignDraftId}:${input.leadId}`), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing)))
        .returning({ id: outboxEvents.id, payload: outboxEvents.payload });
      if (!finishedEvent) return;
      if (delivered) {
        const [attribution] = await transaction.select({ segmentId: accounts.segmentId, segmentName: accountSegments.name, marketSegment: accounts.marketSegment, city: accounts.addressCity, state: accounts.addressState })
          .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
          .leftJoin(accountSegments, and(eq(accountSegments.id, accounts.segmentId), eq(accountSegments.organizationId, accounts.organizationId)))
          .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId))).limit(1);
        const parsedPayload = campaignOutreachPayloadSchema.safeParse(finishedEvent.payload);
        if (attribution && parsedPayload.success) {
          const [campaignTimeZone] = await transaction.select({ timeZone: campaignDrafts.timeZone }).from(campaignDrafts)
            .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId))).limit(1);
          const [profileTimeZone] = parsedPayload.data.assistantProfileId ? await transaction.select({ timeZone: assistantProfiles.outreachTimeZone }).from(assistantProfiles)
            .where(and(eq(assistantProfiles.id, parsedPayload.data.assistantProfileId), eq(assistantProfiles.organizationId, input.organizationId))).limit(1) : [];
          const sentLocalDate = getLocalCampaignDateTime(new Date(), profileTimeZone?.timeZone ?? campaignTimeZone?.timeZone ?? CAMPAIGN_TIME_ZONE_DEFAULT).date;
          await transaction.update(outboxEvents).set({ payload: { ...parsedPayload.data, attributionSnapshot: { segmentId: attribution.segmentId, segmentName: attribution.segmentName, marketSegment: attribution.marketSegment, city: attribution.city, state: attribution.state, sentLocalDate } } })
            .where(and(eq(outboxEvents.id, finishedEvent.id), eq(outboxEvents.organizationId, input.organizationId)));
        }
      }
      const initialDeliveryState = delivered ? 'accepted' : input.deliveryState;
      const [message] = await transaction.update(messages).set({ deliveryState: initialDeliveryState, externalMessageId: input.externalMessageId })
        .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId)))
        .returning({ id: messages.id, deliveryState: messages.deliveryState });
      if (message && input.externalMessageId) {
        const finalDeliveryState = await applyPendingEvolutionMessageStatuses(transaction, {
          organizationId: input.organizationId, channelId: input.channelId, messageId: message.id,
          externalMessageId: input.externalMessageId, currentState: message.deliveryState,
        });
        if (finalDeliveryState !== message.deliveryState) await transaction.update(messages).set({ deliveryState: finalDeliveryState })
          .where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      }
      if (delivered || input.deliveryState === 'failed') {
        const toStatus = delivered ? LEAD_STATUS.contacting : LEAD_STATUS.ready;
        const [updatedLead] = await transaction.update(leads).set({ status: toStatus, ...(delivered ? { lastContactedAt: new Date() } : {}), updatedAt: new Date() }).where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.queued))).returning({ id: leads.id });
        if (updatedLead) await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: input.leadId, fromStatus: LEAD_STATUS.queued, toStatus, changedByUserId: input.actorUserId });
      }
      if (delivered) {
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorType: AUDIT_ACTOR_TYPE.system, action: 'campaign.initial_message_accepted', entityType: CAMPAIGN_AUDIT.entity, entityId: input.campaignDraftId, afterState: { leadId: input.leadId, conversationId: input.conversationId, messageId: input.messageId, channelId: input.channelId } });
        const [remaining] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), inArray(outboxEvents.status, [CAMPAIGN_OUTBOX_STATUS.pending, CAMPAIGN_OUTBOX_STATUS.processing])));
        const [needsReview] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.aggregateId, input.campaignDraftId), eq(outboxEvents.eventType, CAMPAIGN_OUTREACH_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.failed)));
        if ((remaining?.total ?? 0) === 0 && (needsReview?.total ?? 0) === 0) await transaction.update(campaignDrafts).set({ status: CAMPAIGN_DRAFT_STATUS.completed, updatedAt: new Date() }).where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), inArray(campaignDrafts.status, [CAMPAIGN_DRAFT_STATUS.active, CAMPAIGN_DRAFT_STATUS.paused])));
      }
    });
  }

  async operationalSnapshot(input: CampaignOperationalSnapshotRepositoryDto): Promise<CampaignOperationalSnapshotDto | null> {
    const outboxBelongsToActiveCampaign = exists(database.select({ id: campaignDrafts.id }).from(campaignDrafts)
      .where(and(eq(campaignDrafts.organizationId, outboxEvents.organizationId), eq(campaignDrafts.id, outboxEvents.aggregateId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.active))));
    const [draft] = await database.select({ channelId: campaignDrafts.channelId, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, provider: messagingChannels.provider, windowStart: campaignDrafts.windowStart, windowEnd: campaignDrafts.windowEnd, timeZone: campaignDrafts.timeZone, campaignDailyMessageLimit: campaignDrafts.dailyMessageLimit, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds, allowSaturday: campaignDrafts.allowSaturday, allowSunday: campaignDrafts.allowSunday, respectHolidayCalendar: campaignDrafts.respectHolidayCalendar, channelDailyMessageLimit: messagingChannels.dailyMessageLimit, channelDailyMessageCount: sql<number>`(select count(*)::int from ${messages} inner join ${conversations} on ${conversations.id} = ${messages.conversationId} and ${conversations.organizationId} = ${messages.organizationId} where ${messages.organizationId} = ${messagingChannels.organizationId} and ${conversations.channelId} = ${messagingChannels.id} and ${messages.direction} = ${CHANNEL_QUOTA_COUNTED_DIRECTION} and ${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE} and (${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date)`, channelActive: messagingChannels.isActive, channelConfigured: sql<boolean>`(${messagingChannels.credentialsCiphertext} is not null and ${messagingChannels.credentialsIv} is not null and ${messagingChannels.credentialsAuthTag} is not null)`, agentReady: sql<boolean>`coalesce((select ${agentSettings.enabled} and length(trim(${agentSettings.systemPrompt})) >= 100 from ${agentSettings} where ${agentSettings.organizationId} = ${campaignDrafts.organizationId} and ${agentSettings.agentKey} = ${SDR_AGENT_KEY} and (${agentSettings.businessLineId} = ${messagingChannels.businessLineId} or ${agentSettings.businessLineId} is null) order by (${agentSettings.businessLineId} is not null) desc limit 1), false)`, openingMessage: campaignDrafts.openingMessage })
      .from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.draft), campaignLineAccessCondition(input.access))).limit(1);
    if (!draft || !draft.businessLineId) return null;
    const [audience] = await database.select({ total: count() }).from(campaignDraftAudiences)
      .innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId)))
      .where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId)));
    const selected = await this.selectedChannels(new CampaignSelectedChannelsRepositoryDto(input.organizationId, input.campaignDraftId));
    const agentReady = draft.businessLineId ? await this.hasReadyOutboundAssistant(input.organizationId, draft.businessLineId, selected?.map((channel) => channel.id) ?? [], draft.agentReady) : false;
    const channelStats = selected?.length ? await database.select({
      id: messagingChannels.id,
      displayName: messagingChannels.displayName,
      phoneNumber: messagingChannels.phoneNumber,
      dailyMessageLimit: messagingChannels.dailyMessageLimit,
      operationMode: messagingChannels.operationMode,
      isActive: messagingChannels.isActive,
      configured: sql<boolean>`(${messagingChannels.credentialsCiphertext} is not null and ${messagingChannels.credentialsIv} is not null and ${messagingChannels.credentialsAuthTag} is not null)`,
      used: sql<number>`(select count(*)::int from ${messages} inner join ${conversations} on ${conversations.id} = ${messages.conversationId} and ${conversations.organizationId} = ${messages.organizationId} where ${messages.organizationId} = ${messagingChannels.organizationId} and ${conversations.channelId} = ${messagingChannels.id} and ${messages.direction} = ${CHANNEL_QUOTA_COUNTED_DIRECTION} and ${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE} and (${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date)`,
      reserved: sql<number>`(select count(*)::int from ${outboxEvents} where ${outboxEvents.organizationId} = ${messagingChannels.organizationId} and ${outboxEvents.eventType} = ${CAMPAIGN_OUTREACH_EVENT} and ${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.pending} and ${outboxEvents.payload}->>'channelId' = ${messagingChannels.id}::text and (${outboxEvents.availableAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date and ${outboxBelongsToActiveCampaign})`,
      profileName: assistantProfiles.name,
      profileEnabled: sql<boolean>`${assistantProfiles.enabled} and ${assistantProfiles.direction} = 'outbound' and (${assistantProfiles.agentType} is null or ${assistantProfiles.agentType} = ${CAMPAIGN_REQUIRED_AGENT_TYPE})`,
      windowStart: assistantProfiles.outreachWindowStart,
      windowEnd: assistantProfiles.outreachWindowEnd,
      timeZone: assistantProfiles.outreachTimeZone,
      firstContactLimit: assistantProfiles.outreachDailyFirstContactLimit,
      firstContactsUsed: sql<number>`(select count(*)::int from ${outboxEvents} where ${outboxEvents.organizationId} = ${messagingChannels.organizationId} and ${outboxEvents.eventType} = ${CAMPAIGN_OUTREACH_EVENT} and ((${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.processing}) or (${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.published} and (${outboxEvents.publishedAt} at time zone ${assistantProfiles.outreachTimeZone})::date = (now() at time zone ${assistantProfiles.outreachTimeZone})::date) or (${outboxEvents.status} = ${CAMPAIGN_OUTBOX_STATUS.pending} and (${outboxEvents.availableAt} at time zone ${assistantProfiles.outreachTimeZone})::date = (now() at time zone ${assistantProfiles.outreachTimeZone})::date and ${outboxBelongsToActiveCampaign})) and ${outboxEvents.payload}->>'assistantProfileId' = ${assistantProfiles.id}::text)`,
      allowSaturday: assistantProfiles.outreachAllowSaturday,
      allowSunday: assistantProfiles.outreachAllowSunday,
      respectHolidayCalendar: assistantProfiles.outreachRespectHolidayCalendar,
    }).from(messagingChannels)
      .leftJoin(assistantProfiles, and(eq(assistantProfiles.id, messagingChannels.outboundAssistantProfileId), eq(assistantProfiles.organizationId, messagingChannels.organizationId), eq(assistantProfiles.businessLineId, messagingChannels.businessLineId), eq(assistantProfiles.direction, 'outbound')))
      .where(and(eq(messagingChannels.organizationId, input.organizationId), inArray(messagingChannels.id, selected.map((channel) => channel.id)))) : [];
    const [nationalHolidays, organizationNoSendDates] = await Promise.all([
      database.select({ date: campaignNationalHolidays.date, name: campaignNationalHolidays.name }).from(campaignNationalHolidays).where(eq(campaignNationalHolidays.countryCode, 'BR')),
      database.select({ date: campaignNoSendDates.date, name: campaignNoSendDates.name }).from(campaignNoSendDates).where(eq(campaignNoSendDates.organizationId, input.organizationId)),
    ]);
    const holidaysByDate = new Map([...organizationNoSendDates, ...nationalHolidays].map((holiday) => [holiday.date, holiday]));
    const holidays = [...holidaysByDate.values()].sort((left, right) => left.date.localeCompare(right.date));
    const quotaChannels = channelStats.filter((channel) => channel.isActive && channel.configured && channel.operationMode !== 'inbound');
    return new CampaignOperationalSnapshotDto(draft.channelId, channelProviderSchema.parse(draft.provider), audience?.total ?? 0, channelStats.some((channel) => channel.isActive && channel.operationMode !== 'inbound'), quotaChannels.length > 0, agentReady, draft.windowStart, draft.windowEnd, draft.timeZone, draft.campaignDailyMessageLimit, draft.minimumDelaySeconds, draft.allowSaturday, draft.allowSunday, draft.respectHolidayCalendar, quotaChannels.reduce((total, channel) => total + channel.dailyMessageLimit, 0), quotaChannels.reduce((total, channel) => total + channel.used, 0), draft.openingMessage, holidays, quotaChannels.map((channel) => new CampaignChannelQuotaSnapshotDto(channel.id, channel.displayName, channel.phoneNumber, channel.dailyMessageLimit, channel.used, channel.reserved, channel.profileName, channel.profileEnabled, channel.windowStart ?? draft.windowStart, channel.windowEnd ?? draft.windowEnd, channel.timeZone ?? draft.timeZone, channel.firstContactLimit ?? null, channel.firstContactsUsed ?? 0, channel.allowSaturday ?? draft.allowSaturday, channel.allowSunday ?? draft.allowSunday, channel.respectHolidayCalendar ?? draft.respectHolidayCalendar)));
  }

  async list(input: CampaignDraftListRepositoryDto): Promise<CampaignDraftPageDto> {
    const { organizationId } = input;
    const { limit, offset } = input.query;
    const lineAccess = campaignLineAccessCondition(input.access);
    const visibleCampaigns = and(eq(campaignDrafts.organizationId, organizationId), lineAccess);
    const [rows, [totalRow]] = await Promise.all([database.select({ id: campaignDrafts.id, name: campaignDrafts.name, openingMessage: campaignDrafts.openingMessage, channelId: campaignDrafts.channelId, channelName: messagingChannels.displayName, channelPhoneNumber: messagingChannels.phoneNumber, windowStart: campaignDrafts.windowStart, windowEnd: campaignDrafts.windowEnd, timeZone: campaignDrafts.timeZone, dailyMessageLimit: campaignDrafts.dailyMessageLimit, minimumDelaySeconds: campaignDrafts.minimumDelaySeconds, allowSaturday: campaignDrafts.allowSaturday, allowSunday: campaignDrafts.allowSunday, respectHolidayCalendar: campaignDrafts.respectHolidayCalendar, status: campaignDrafts.status, createdAt: campaignDrafts.createdAt })
      .from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(visibleCampaigns).orderBy(desc(campaignDrafts.createdAt), desc(campaignDrafts.id)).limit(limit + 1).offset(offset),
      database.select({ total: count() }).from(campaignDrafts).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId))).where(visibleCampaigns),
    ]);
    const hasNextPage = rows.length > limit;
    const pageRows = rows.slice(0, limit);
    const audienceCounts = pageRows.length === 0 ? [] : await database.select({ campaignDraftId: campaignDraftAudiences.campaignDraftId, total: count() }).from(campaignDraftAudiences)
      .innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId)))
      .innerJoin(campaignDrafts, and(eq(campaignDrafts.id, campaignDraftAudiences.campaignDraftId), eq(campaignDrafts.organizationId, campaignDraftAudiences.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDraftAudiences.organizationId, organizationId), inArray(campaignDraftAudiences.campaignDraftId, pageRows.map((row) => row.id)), eq(leads.businessLineId, messagingChannels.businessLineId))).groupBy(campaignDraftAudiences.campaignDraftId);
    const audienceCountByDraft = new Map(audienceCounts.map((row) => [row.campaignDraftId, row.total]));
    const linkedChannels = pageRows.length === 0 ? [] : await database.select({ campaignDraftId: campaignDraftChannels.campaignDraftId, channelId: campaignDraftChannels.channelId, displayName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber })
      .from(campaignDraftChannels).innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDraftChannels.channelId), eq(messagingChannels.organizationId, campaignDraftChannels.organizationId)))
      .where(and(eq(campaignDraftChannels.organizationId, organizationId), inArray(campaignDraftChannels.campaignDraftId, pageRows.map((row) => row.id)))).orderBy(campaignDraftChannels.position);
    const channelsByDraft = new Map<string, typeof linkedChannels>();
    for (const channel of linkedChannels) channelsByDraft.set(channel.campaignDraftId, [...(channelsByDraft.get(channel.campaignDraftId) ?? []), channel]);
    const data = pageRows.map((row) => {
      const selected = channelsByDraft.get(row.id) ?? [{ campaignDraftId: row.id, channelId: row.channelId, displayName: row.channelName, phoneNumber: row.channelPhoneNumber }];
      return new CampaignDraftDto(row.id, row.name, row.openingMessage, row.channelId, row.channelName, row.channelPhoneNumber, row.windowStart, row.windowEnd, row.timeZone, row.dailyMessageLimit, row.minimumDelaySeconds, row.allowSaturday, row.allowSunday, row.respectHolidayCalendar, row.status, audienceCountByDraft.get(row.id) ?? 0, row.createdAt.toISOString(), selected.map((channel) => channel.channelId), selected.map((channel) => `${channel.displayName} · ${channel.phoneNumber}`));
    });
    return new CampaignDraftPageDto(data, { limit, offset, total: totalRow?.total ?? 0, hasNextPage });
  }

  async getAudiencePreview(input: CampaignAudiencePreviewRepositoryDto): Promise<CampaignAudiencePreviewDto | null> {
      const [draft] = await database.select({ channelId: campaignDrafts.channelId, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
      .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.draft), campaignLineAccessCondition(input.access))).limit(1);
    if (!draft || !draft.businessLineId) return null;
    const selectedChannels = await this.selectedChannels(new CampaignSelectedChannelsRepositoryDto(input.organizationId, input.campaignDraftId));
    const conditions = [eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, draft.businessLineId)];
    const accessCondition = campaignLeadAccessCondition(input.access);
    if (accessCondition) conditions.push(accessCondition);
    if (input.query.status) conditions.push(eq(leads.status, input.query.status));
    if (input.query.source) conditions.push(eq(leads.source, input.query.source));
    const search = input.query.search.trim();
    if (search) conditions.push(or(ilike(accounts.name, `%${search}%`), ilike(people.name, `%${search}%`), ilike(people.phone, `%${search}%`), ilike(accounts.phone, `%${search}%`))!);
    const [rows, [countRow], [agent], selectedRows] = await Promise.all([
      database.select({ leadId: leads.id, accountName: accounts.name, source: leads.source, status: leads.status, contactName: people.name, phone: people.phone, companyPhone: accounts.phone, primaryContactId: leadContacts.id, outreachDecision: leadContacts.outreachDecision,
        hasConversation: sql<boolean>`${exists(database.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), or(inArray(conversations.status, SDR_ACTIVE_CONVERSATION_STATUSES), eq(conversations.whatsappBlocked, true)))))}`,
        hasPriorCampaignOutreach: sql<boolean>`${exists(database.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), eq(conversations.origin, 'campaign'))))}`,
      }).from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
        .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
        .where(and(...conditions)).orderBy(desc(leads.createdAt), desc(leads.id)).limit(input.query.limit).offset(input.query.offset),
      database.select({ total: count() }).from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true))).leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId))).where(and(...conditions)),
      database.select({ enabled: agentSettings.enabled, hasPrompt: sql<boolean>`length(trim(${agentSettings.systemPrompt})) >= 100` }).from(agentSettings).where(and(eq(agentSettings.organizationId, input.organizationId), eq(agentSettings.agentKey, SDR_AGENT_KEY), or(eq(agentSettings.businessLineId, draft.businessLineId), isNull(agentSettings.businessLineId)))).orderBy(desc(sql`(${agentSettings.businessLineId} is not null)`)).limit(1),
      database.select({ leadId: campaignDraftAudiences.leadId }).from(campaignDraftAudiences).innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId))).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId), campaignLeadAccessCondition(input.access))),
    ]);
    const selectedLeadIds = selectedRows.map((row) => row.leadId);
    const selectedSet = new Set(selectedLeadIds);
    const channelReady = Boolean(selectedChannels?.some((channel) => channel.active && channel.configured && channel.operationMode !== 'inbound'));
    const agentReady = await this.hasReadyOutboundAssistant(input.organizationId, draft.businessLineId, selectedChannels?.filter((channel) => channel.active && channel.configured && channel.operationMode !== 'inbound').map((channel) => channel.id) ?? [], Boolean(agent?.enabled && agent.hasPrompt));
    const audience = rows.map((lead) => {
      const phone = resolveRecipientPhone(lead.phone, lead.companyPhone);
      const blockers = audienceBlockers({ ...lead, phone }, channelReady, agentReady);
      return new CampaignAudienceLeadDto(lead.leadId, lead.accountName, lead.contactName, phone, lead.status, lead.source, blockers, selectedSet.has(lead.leadId));
    });
    const eligible = audience.filter((lead) => lead.blockers.length === 0).length;
    const total = countRow?.total ?? 0;
    const [{ total: allSelectedCount }] = await database.select({ total: count() }).from(campaignDraftAudiences).innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId))).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId)));
    return new CampaignAudiencePreviewDto(audience, { eligible, excluded: audience.length - eligible }, selectedLeadIds, (allSelectedCount ?? 0) - selectedLeadIds.length, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + rows.length < total });
  }

  async saveAudience(input: CampaignAudienceSaveRepositoryDto): Promise<CampaignAudienceSaveDto | null> {
    return database.transaction(async (transaction) => {
      const [draft] = await transaction.select({ channelId: campaignDrafts.channelId, businessLineId: messagingChannels.businessLineId }).from(campaignDrafts)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, campaignDrafts.channelId), eq(messagingChannels.organizationId, campaignDrafts.organizationId)))
        .where(and(eq(campaignDrafts.id, input.campaignDraftId), eq(campaignDrafts.organizationId, input.organizationId), eq(campaignDrafts.status, CAMPAIGN_DRAFT_STATUS.draft), campaignLineAccessCondition(input.access))).for('update', { of: campaignDrafts }).limit(1);
      if (!draft || !draft.businessLineId) return null;
      const linkedChannels = await transaction.select({ channelId: campaignDraftChannels.channelId }).from(campaignDraftChannels).where(and(eq(campaignDraftChannels.organizationId, input.organizationId), eq(campaignDraftChannels.campaignDraftId, input.campaignDraftId)));
      const channelIds = linkedChannels.length ? linkedChannels.map((channel) => channel.channelId) : [draft.channelId];
      const eligibleChannels = await transaction.select({ id: messagingChannels.id, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, operationMode: messagingChannels.operationMode }).from(messagingChannels)
        .where(and(inArray(messagingChannels.id, channelIds), eq(messagingChannels.organizationId, input.organizationId), campaignLineAccessCondition(input.access), eq(messagingChannels.isActive, true), sql`${messagingChannels.credentialsCiphertext} is not null`, sql`${messagingChannels.credentialsIv} is not null`, sql`${messagingChannels.credentialsAuthTag} is not null`));
      const channelReady = eligibleChannels.some((channel) => channel.operationMode !== 'inbound');
      const [agent] = await transaction.select({ enabled: agentSettings.enabled, hasPrompt: sql<boolean>`length(trim(${agentSettings.systemPrompt})) >= 100` }).from(agentSettings).where(and(eq(agentSettings.organizationId, input.organizationId), eq(agentSettings.agentKey, SDR_AGENT_KEY), or(eq(agentSettings.businessLineId, draft.businessLineId), isNull(agentSettings.businessLineId)))).orderBy(desc(sql`(${agentSettings.businessLineId} is not null)`)).limit(1);
      const profileIds = eligibleChannels.flatMap((channel) => channel.outboundAssistantProfileId ? [channel.outboundAssistantProfileId] : []);
      const readyProfiles = profileIds.length ? await transaction.select({ id: assistantProfiles.id }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.organizationId, input.organizationId), eq(assistantProfiles.businessLineId, draft.businessLineId), eq(assistantProfiles.direction, 'outbound'), eq(assistantProfiles.enabled, true), inArray(assistantProfiles.id, profileIds))) : [];
      const readyProfileIds = new Set(readyProfiles.map((profile) => profile.id));
      const legacyAgentReady = Boolean(agent?.enabled && agent.hasPrompt);
      const agentReady = eligibleChannels.some((channel) => channel.operationMode !== 'inbound' && (channel.outboundAssistantProfileId ? readyProfileIds.has(channel.outboundAssistantProfileId) : legacyAgentReady));
      const conditions = [eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, draft.businessLineId), inArray(leads.id, input.input.leadIds)];
      const accessCondition = campaignLeadAccessCondition(input.access);
      if (accessCondition) conditions.push(accessCondition);
      const candidates = input.input.leadIds.length === 0 ? [] : await transaction.select({ leadId: leads.id, status: leads.status, primaryContactId: leadContacts.id, phone: people.phone, companyPhone: accounts.phone, outreachDecision: leadContacts.outreachDecision,
        hasConversation: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), or(inArray(conversations.status, SDR_ACTIVE_CONVERSATION_STATUSES), eq(conversations.whatsappBlocked, true)))))}`,
        hasPriorCampaignOutreach: sql<boolean>`${exists(transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, leadContacts.personId), eq(conversations.origin, 'campaign'))))}`,
      }).from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).leftJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.isPrimary, true)))
        .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId))).where(and(...conditions));
      if (candidates.length !== input.input.leadIds.length || candidates.some((lead) => audienceBlockers({ ...lead, phone: resolveRecipientPhone(lead.phone, lead.companyPhone) }, channelReady, agentReady).length > 0)) {
        throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.audienceIneligible, message: 'One or more selected leads are no longer eligible. Refresh the preview and review the exclusions.' });
      }
      const previousRows = await transaction.select({ leadId: campaignDraftAudiences.leadId, selectedByUserId: campaignDraftAudiences.selectedByUserId, createdAt: campaignDraftAudiences.createdAt }).from(campaignDraftAudiences).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId)));
      const [lineLeadRows, visibleLeadRows] = previousRows.length === 0 ? [[], []] : await Promise.all([
        transaction.select({ leadId: leads.id }).from(campaignDraftAudiences).innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId))).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId))),
        transaction.select({ leadId: leads.id }).from(campaignDraftAudiences).innerJoin(leads, and(eq(leads.id, campaignDraftAudiences.leadId), eq(leads.organizationId, campaignDraftAudiences.organizationId))).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId), eq(leads.businessLineId, draft.businessLineId), campaignLeadAccessCondition(input.access))),
      ]);
      const visibleLeadIds = new Set(visibleLeadRows.map((row) => row.leadId));
      const lineLeadIds = new Set(lineLeadRows.map((row) => row.leadId));
      const preservedRows = previousRows.filter((row) => lineLeadIds.has(row.leadId) && !visibleLeadIds.has(row.leadId));
      const nextLeadIds = [...preservedRows.map((row) => row.leadId), ...input.input.leadIds];
      if (nextLeadIds.length > CAMPAIGN_AUDIENCE_MAX_LEADS) throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.audienceLimit, message: 'The saved audience limit was exceeded. Ask an organization manager to review inaccessible selections.' });
      const nextLeadSet = new Set(nextLeadIds);
      if (previousRows.length === nextLeadSet.size && previousRows.every((row) => nextLeadSet.has(row.leadId))) return new CampaignAudienceSaveDto(input.campaignDraftId, nextLeadIds.length);
      await transaction.delete(campaignDraftAudiences).where(and(eq(campaignDraftAudiences.organizationId, input.organizationId), eq(campaignDraftAudiences.campaignDraftId, input.campaignDraftId)));
      const audienceRows = [...preservedRows.map((row) => ({ organizationId: input.organizationId, campaignDraftId: input.campaignDraftId, leadId: row.leadId, selectedByUserId: row.selectedByUserId, createdAt: row.createdAt })), ...input.input.leadIds.map((leadId) => ({ organizationId: input.organizationId, campaignDraftId: input.campaignDraftId, leadId, selectedByUserId: input.userId }))];
      if (audienceRows.length > 0) await transaction.insert(campaignDraftAudiences).values(audienceRows);
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: AUDIT_ACTOR_TYPE.user, action: CAMPAIGN_AUDIENCE_AUDIT_ACTION, entityType: CAMPAIGN_AUDIT.entity, entityId: input.campaignDraftId, correlationId: input.correlationId, beforeState: { selectedCount: previousRows.length }, afterState: { selectedCount: nextLeadIds.length, visibleSelectedCount: input.input.leadIds.length } });
      return new CampaignAudienceSaveDto(input.campaignDraftId, nextLeadIds.length);
    });
  }

  async create(input: CampaignDraftCreateRepositoryDto): Promise<CampaignDraftDto | null | 'cross_line_channels'> {
    return database.transaction(async (transaction) => {
      const requestedChannelIds = input.input.channelIds ?? [input.input.channelId];
      const channels = await transaction.select({ id: messagingChannels.id, businessLineId: messagingChannels.businessLineId, displayName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber, operationMode: messagingChannels.operationMode }).from(messagingChannels)
        .where(and(inArray(messagingChannels.id, requestedChannelIds), eq(messagingChannels.organizationId, input.organizationId), campaignLineAccessCondition(input.access), eq(messagingChannels.isActive, true), sql`${messagingChannels.credentialsCiphertext} is not null`, sql`${messagingChannels.credentialsIv} is not null`, sql`${messagingChannels.credentialsAuthTag} is not null`));
      if (channels.length !== requestedChannelIds.length || channels.some((channel) => channel.operationMode === 'inbound')) return null;
      const primary = channels.find((channel) => channel.id === input.input.channelId);
      if (!primary) return null;
      if (channels.some((channel) => channel.businessLineId !== primary.businessLineId)) return 'cross_line_channels';
      try {
        const [row] = await transaction.insert(campaignDrafts).values({ organizationId: input.organizationId, channelId: primary.id, name: input.input.name, openingMessage: input.input.openingMessage, windowStart: input.input.windowStart, windowEnd: input.input.windowEnd, timeZone: input.input.timeZone, dailyMessageLimit: input.input.dailyMessageLimit, minimumDelaySeconds: input.input.minimumDelaySeconds, allowSaturday: input.input.allowSaturday, allowSunday: input.input.allowSunday, respectHolidayCalendar: input.input.respectHolidayCalendar, status: CAMPAIGN_DRAFT_STATUS.draft, createdByUserId: input.userId }).returning();
        await transaction.insert(campaignDraftChannels).values(requestedChannelIds.map((channelId, position) => ({ organizationId: input.organizationId, campaignDraftId: row.id, channelId, position })));
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: AUDIT_ACTOR_TYPE.user, action: CAMPAIGN_AUDIT.created, entityType: CAMPAIGN_AUDIT.entity, entityId: row.id, correlationId: input.correlationId, afterState: { name: row.name, channelId: primary.id, channelIds: requestedChannelIds, windowStart: row.windowStart, windowEnd: row.windowEnd, timeZone: row.timeZone, dailyMessageLimit: row.dailyMessageLimit, minimumDelaySeconds: row.minimumDelaySeconds, allowSaturday: row.allowSaturday, allowSunday: row.allowSunday, respectHolidayCalendar: row.respectHolidayCalendar, status: row.status } });
        return new CampaignDraftDto(row.id, row.name, row.openingMessage, primary.id, primary.displayName, primary.phoneNumber, row.windowStart, row.windowEnd, row.timeZone, row.dailyMessageLimit, row.minimumDelaySeconds, row.allowSaturday, row.allowSunday, row.respectHolidayCalendar, row.status, 0, row.createdAt.toISOString(), requestedChannelIds, requestedChannelIds.map((id) => { const channel = channels.find((item) => item.id === id); return channel ? `${channel.displayName} · ${channel.phoneNumber}` : ''; }));
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === DATABASE_FOREIGN_KEY_VIOLATION_CODE) throw new ConflictException({ code: CAMPAIGN_ERROR_CODE.channelInvalid, message: 'The selected channel is no longer available.' });
        throw error;
      }
    });
  }
}
