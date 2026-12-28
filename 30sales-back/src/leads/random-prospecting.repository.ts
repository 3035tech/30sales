import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, exists, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { accounts, assistantProfiles, auditEvents, businessLineMembers, businessLines, campaignDraftAudiences, campaignDrafts, campaignNationalHolidays, campaignNoSendDates, channelBusinessHours, conversations, leadContacts, leadStatusHistory, leads, messages, messagingChannels, outboxEvents, people } from '../db/schema';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { AUDIT_ACTOR_TYPE, hasOrganizationRole, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { CONTACT_OUTREACH_DECISION, LEAD_STATUS, SDR_ACTIVE_CONVERSATION_STATUSES } from './constants';
import { CAMPAIGN_DRAFT_STATUS, CAMPAIGN_OUTBOX_STATUS } from '../campaigns/campaigns.constants';
import { CHANNEL_QUOTA_COUNTED_DIRECTION, CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE } from '../channels/channels.constants';
import { isWithinBusinessHours } from '../channels/channel-assistant-schedule';
import { renderAssistantMessageTemplate } from '../agents/assistant-message-template';
import { normalizeBrazilianPhone } from '../inbox/phone-utils';

export const RANDOM_PROSPECTING_EVENT = 'sdr.random_first_contact_requested';
const EVENT_PREFIX = 'sdr-random-first-contact:';
const LEASE_MS = 120_000;
const RETRY_MS = 60_000;

type RandomOutreachPayload = {
  organizationId: string;
  assistantProfileId: string;
  actorUserId: string;
  channelId: string;
  leadId: string;
  leadContactId: string | null;
  bodyText: string;
  companyName: string;
  recipientPhone: string;
  localDate: string;
  isReferral?: boolean;
};

export type RandomOutreachEnqueueResult = {
  outcome: 'profile_unavailable' | 'profile_owner_missing' | 'channel_unavailable' | 'actor_unauthorized' | 'line_access_missing' | 'outside_send_window' | 'daily_limit_reached' | 'no_eligible_lead' | 'invalid_phone' | 'empty_message_template' | 'reservation_conflict' | 'scheduled';
  organizationId?: string;
  assistantProfileId?: string;
  channelId?: string;
  leadId?: string;
  localDate?: string;
  localTime?: string;
  timeZone?: string;
  windowStart?: string;
  windowEnd?: string;
  availableAt?: string;
  profileDailyLimit?: number;
  profileUsed?: number;
  profilePending?: number;
  channelDailyLimit?: number;
  channelUsed?: number;
};

function localParts(date: Date, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (key: string) => parts.find((part) => part.type === key)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

function localTimeAsUtc(localDate: string, localTime: string, timeZone: string): Date {
  const [year, month, day] = localDate.split('-').map(Number);
  const [hour, minute] = localTime.split(':').map(Number);
  const localUtc = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(localUtc));
  const get = (key: string) => Number(parts.find((part) => part.type === key)?.value ?? 0);
  return new Date(localUtc - (Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute')) - localUtc));
}

function shiftDate(date: string, amount: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function randomDelaySeconds(maxSeconds: number): number {
  const bounded = Math.max(0, Math.floor(maxSeconds));
  return bounded === 0 ? 0 : Math.floor(Math.random() * (bounded + 1));
}

function allowedWeekday(date: Date, timeZone: string, allowSaturday: boolean, allowSunday: boolean): boolean {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(date);
  if (day === 'Sat') return allowSaturday;
  if (day === 'Sun') return allowSunday;
  return true;
}

function validPhone(phone: string | null): phone is string {
  const digits = phone?.replace(/\D/g, '') ?? '';
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith('0');
}

function normalizedRecipientPhone(phone: string): string {
  return normalizeBrazilianPhone(phone.replace(/\D/g, ''));
}

@Injectable()
export class RandomProspectingRepository {
  async revalidateBeforeSend(input: { organizationId: string; assistantProfileId: string; actorUserId: string; channelId: string; leadId: string; leadContactId: string | null; conversationId: string; recipientPhone: string; isReferral?: boolean }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const [profile] = await transaction.select({ enabled: assistantProfiles.enabled, outreachMode: assistantProfiles.outreachMode, businessLineId: assistantProfiles.businessLineId, actorUserId: assistantProfiles.updatedByUserId }).from(assistantProfiles).where(and(eq(assistantProfiles.id, input.assistantProfileId), eq(assistantProfiles.organizationId, input.organizationId))).limit(1);
      const [channel] = await transaction.select({ active: messagingChannels.isActive, outboundProfileId: messagingChannels.outboundAssistantProfileId, operationMode: messagingChannels.operationMode }).from(messagingChannels).where(and(eq(messagingChannels.id, input.channelId), eq(messagingChannels.organizationId, input.organizationId), isNull(messagingChannels.deletedAt))).limit(1);
      const phoneSourceMatches = input.leadContactId
        ? and(eq(leadContacts.id, input.leadContactId), eq(leadContacts.outreachDecision, CONTACT_OUTREACH_DECISION.approved), sql`regexp_replace(coalesce(${people.phone}, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(${input.recipientPhone}, ''), '[^0-9]', '', 'g')`)
        : and(isNull(leadContacts.id), sql`regexp_replace(coalesce(${accounts.phone}, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(${input.recipientPhone}, ''), '[^0-9]', '', 'g')`);
      const [lead] = await transaction.select({ id: leads.id }).from(leads)
        .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .leftJoin(leadContacts, input.leadContactId ? and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.id, input.leadContactId)) : and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), sql`false`))
        .leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
        .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, profile?.businessLineId ?? ''), eq(leads.status, LEAD_STATUS.queued), phoneSourceMatches,
          sql`length(regexp_replace(coalesce(${input.leadContactId ? people.phone : accounts.phone}, ''), '[^0-9]', '', 'g')) between 8 and 15`,
          sql`left(regexp_replace(coalesce(${input.leadContactId ? people.phone : accounts.phone}, ''), '[^0-9]', '', 'g'), 1) <> '0'`,
          sql`not exists (select 1 from ${leadContacts} blocked_contact where blocked_contact.organization_id = ${leads.organizationId} and blocked_contact.lead_id = ${leads.id} and blocked_contact.outreach_decision = 'blocked')`)).limit(1);
      const [currentConversation] = await transaction.select({ personId: conversations.personId }).from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
      const [blocked] = await transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.whatsappBlocked, true), or(currentConversation?.personId ? eq(conversations.personId, currentConversation.personId) : sql`false`, sql`regexp_replace(coalesce(${conversations.providerRecipientId}, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(${input.recipientPhone}, ''), '[^0-9]', '', 'g')`))).limit(1);
      const actor = profile?.actorUserId ? await transaction.select({ role: authMember.role, memberId: authMember.id }).from(authMember).where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, profile.actorUserId))).limit(1) : [];
      if (!profile || profile.actorUserId !== input.actorUserId || !profile.enabled || (!input.isReferral && profile.outreachMode !== 'random') || !channel?.active || channel.outboundProfileId !== input.assistantProfileId || channel.operationMode === 'inbound' || !lead || blocked || !actor[0] || !hasOrganizationRole(actor[0].role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES)) return false;
      if (hasOrganizationRole(actor[0].role, ORGANIZATION_MANAGEMENT_ROLES)) return true;
      const [membership] = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers).where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, profile.businessLineId), eq(businessLineMembers.memberId, actor[0].memberId))).limit(1);
      return Boolean(membership);
    });
  }

  async enqueueNext(): Promise<RandomOutreachEnqueueResult> {
    return database.transaction(async (transaction): Promise<RandomOutreachEnqueueResult> => {
      const [profile] = await transaction.select({ id: assistantProfiles.id, organizationId: assistantProfiles.organizationId, businessLineId: assistantProfiles.businessLineId, updatedByUserId: assistantProfiles.updatedByUserId, senderName: authUser.name, variants: assistantProfiles.firstContactMessageVariants, windowStart: assistantProfiles.outreachWindowStart, windowEnd: assistantProfiles.outreachWindowEnd, timeZone: assistantProfiles.outreachTimeZone, dailyLimit: assistantProfiles.outreachDailyFirstContactLimit, allowSaturday: assistantProfiles.outreachAllowSaturday, allowSunday: assistantProfiles.outreachAllowSunday, respectHolidays: assistantProfiles.outreachRespectHolidayCalendar })
        .from(assistantProfiles).leftJoin(authUser, eq(authUser.id, assistantProfiles.updatedByUserId)).where(and(eq(assistantProfiles.enabled, true), eq(assistantProfiles.direction, 'outbound'), or(eq(assistantProfiles.agentType, 'first_contact'), isNull(assistantProfiles.agentType)), eq(assistantProfiles.outreachMode, 'random'), sql`cardinality(${assistantProfiles.firstContactMessageVariants}) > 0`)).orderBy(assistantProfiles.updatedAt).for('update', { of: assistantProfiles, skipLocked: true }).limit(1);
      if (!profile) return { outcome: 'profile_unavailable' };
      if (!profile.updatedByUserId) return { outcome: 'profile_owner_missing', organizationId: profile.organizationId, assistantProfileId: profile.id };
      const [channel] = await transaction.select({ id: messagingChannels.id, phoneNumber: messagingChannels.phoneNumber, displayName: messagingChannels.displayName, provider: messagingChannels.provider, businessLineId: messagingChannels.businessLineId, isActive: messagingChannels.isActive, operationMode: messagingChannels.operationMode, dailyMessageLimit: messagingChannels.dailyMessageLimit, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone })
        .from(messagingChannels).where(and(eq(messagingChannels.organizationId, profile.organizationId), eq(messagingChannels.businessLineId, profile.businessLineId), eq(messagingChannels.outboundAssistantProfileId, profile.id), eq(messagingChannels.isActive, true), isNull(messagingChannels.deletedAt), ne(messagingChannels.operationMode, 'inbound'))).orderBy(messagingChannels.id).limit(1);
      if (!channel) return { outcome: 'channel_unavailable', organizationId: profile.organizationId, assistantProfileId: profile.id };
      const actor = await transaction.select({ role: authMember.role, memberId: authMember.id }).from(authMember).where(and(eq(authMember.organizationId, profile.organizationId), eq(authMember.userId, profile.updatedByUserId))).limit(1);
      if (!actor.length || !hasOrganizationRole(actor[0].role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES)) return { outcome: 'actor_unauthorized', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id };
      const canManageAll = hasOrganizationRole(actor[0].role, ORGANIZATION_MANAGEMENT_ROLES);
      if (!canManageAll) {
        const membership = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers).where(and(eq(businessLineMembers.organizationId, profile.organizationId), eq(businessLineMembers.businessLineId, profile.businessLineId), eq(businessLineMembers.memberId, actor[0].memberId))).limit(1);
        if (!membership.length) return { outcome: 'line_access_missing', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id };
      }

      const now = new Date();
      const local = localParts(now, profile.timeZone);
      const holidayRows = profile.respectHolidays ? await transaction.select({ date: campaignNationalHolidays.date }).from(campaignNationalHolidays).where(eq(campaignNationalHolidays.countryCode, 'BR')) : [];
      const noSendRows = profile.respectHolidays ? await transaction.select({ date: campaignNoSendDates.date }).from(campaignNoSendDates).where(eq(campaignNoSendDates.organizationId, profile.organizationId)) : [];
      const blockedDates = new Set([...holidayRows, ...noSendRows].map((row) => row.date));
      let sendDate = local.date;
      for (let i = 0; i < 370; i += 1) {
        const probe = localTimeAsUtc(sendDate, '12:00', profile.timeZone);
        if (allowedWeekday(probe, profile.timeZone, profile.allowSaturday, profile.allowSunday) && !blockedDates.has(sendDate)) break;
        sendDate = shiftDate(sendDate, 1);
      }
      const startAt = localTimeAsUtc(sendDate, profile.windowStart, profile.timeZone);
      const endAt = localTimeAsUtc(sendDate, profile.windowEnd, profile.timeZone);
      const windowStart = sendDate === local.date && now > startAt ? now : startAt;
      if (endAt <= windowStart) return { outcome: 'outside_send_window', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, localDate: local.date, localTime: local.time, timeZone: profile.timeZone, windowStart: profile.windowStart, windowEnd: profile.windowEnd };

      const processedAtExpr = sql<Date | null>`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`;
      const [usedProfile] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, profile.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${processedAtExpr} at time zone ${profile.timeZone})::date = ${local.date}`, sql`${processedAtExpr} is not null`))));
      const [pendingProfile] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, profile.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, sql`(${outboxEvents.availableAt} at time zone ${profile.timeZone})::date = ${sendDate}`));
      const [usedChannel] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId))).where(and(eq(messages.organizationId, profile.organizationId), eq(conversations.channelId, channel.id), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), ne(messages.deliveryState, CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE), sql`(${messages.occurredAt} at time zone ${channel.dailyLimitTimeZone})::date = ${localParts(now, channel.dailyLimitTimeZone).date}`));
      const slots = Math.min(profile.dailyLimit - (usedProfile?.total ?? 0) - (pendingProfile?.total ?? 0), channel.dailyMessageLimit - (usedChannel?.total ?? 0));
      if (slots <= 0) return { outcome: 'daily_limit_reached', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, localDate: local.date, timeZone: profile.timeZone, profileDailyLimit: profile.dailyLimit, profileUsed: usedProfile?.total ?? 0, profilePending: pendingProfile?.total ?? 0, channelDailyLimit: channel.dailyMessageLimit, channelUsed: usedChannel?.total ?? 0 };
      const pendingRows = await transaction.select({ availableAt: outboxEvents.availableAt }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, profile.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, sql`(${outboxEvents.availableAt} at time zone ${profile.timeZone})::date = ${sendDate}`)).orderBy(desc(outboxEvents.availableAt)).limit(1);
      const [lastProcessedRow] = await transaction.select({ processedAt: processedAtExpr }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, profile.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${profile.id}::text`, eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${processedAtExpr} at time zone ${profile.timeZone})::date = ${sendDate}`, sql`${processedAtExpr} is not null`)).orderBy(desc(processedAtExpr)).limit(1);
      const latestPendingAt = pendingRows[0]?.availableAt && pendingRows[0].availableAt > windowStart ? pendingRows[0].availableAt : null;
      const latestProcessedAt = lastProcessedRow?.processedAt && lastProcessedRow.processedAt > windowStart ? lastProcessedRow.processedAt : null;
      const lastReservedAt = latestPendingAt && latestProcessedAt ? (latestPendingAt > latestProcessedAt ? latestPendingAt : latestProcessedAt) : (latestPendingAt ?? latestProcessedAt ?? windowStart);
      const secondsRemaining = Math.max(0, (endAt.getTime() - lastReservedAt.getTime()) / 1000);
      const interval = Math.max(1, secondsRemaining / slots);
      const targetAt = new Date(lastReservedAt.getTime() + Math.floor(interval * (0.5 + Math.random()) * 1000));
      if (targetAt >= endAt) return { outcome: 'outside_send_window', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, localDate: local.date, localTime: local.time, timeZone: profile.timeZone, windowStart: profile.windowStart, windowEnd: profile.windowEnd };
      const eligibleRecipient = transaction.select({ leadContactId: sql<string>`${leadContacts.id}`.as('leadContactId'), personId: sql<string>`${people.id}`.as('personId'), personName: people.name, phone: people.phone, outreachDecision: leadContacts.outreachDecision })
        .from(leadContacts).innerJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId)))
        .where(and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.outreachDecision, CONTACT_OUTREACH_DECISION.approved), sql`length(regexp_replace(coalesce(${people.phone}, ''), '[^0-9]', '', 'g')) between 8 and 15`, sql`left(regexp_replace(coalesce(${people.phone}, ''), '[^0-9]', '', 'g'), 1) <> '0'`, sql`not exists (select 1 from ${conversations} where ${conversations.organizationId} = ${profile.organizationId} and ${conversations.personId} = ${people.id} and (${conversations.whatsappBlocked} = true or ${conversations.status} in ('open', 'pending', 'snoozed') or (${conversations.origin} = 'prospecting' and ${conversations.status} <> 'resolved')))`))
        .orderBy(desc(leadContacts.isPrimary), leadContacts.createdAt, leadContacts.id).limit(1).as('eligible_recipient');
      const [candidate] = await transaction.select({ leadId: leads.id, accountId: leads.accountId, accountName: accounts.name, businessLineName: businessLines.name, leadContactId: eligibleRecipient.leadContactId, personId: eligibleRecipient.personId, personName: eligibleRecipient.personName, phone: sql<string | null>`coalesce(${eligibleRecipient.phone}, ${accounts.phone})`, status: leads.status, outreachDecision: eligibleRecipient.outreachDecision })
        .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, leads.businessLineId), eq(businessLines.organizationId, leads.organizationId), eq(businessLines.status, 'active'))).leftJoinLateral(eligibleRecipient, sql`true`)
        .where(and(eq(leads.organizationId, profile.organizationId), eq(leads.businessLineId, profile.businessLineId), inArray(leads.status, [LEAD_STATUS.new, LEAD_STATUS.ready]),
          sql`(${eligibleRecipient.leadContactId} is not null or (length(regexp_replace(coalesce(${accounts.phone}, ''), '[^0-9]', '', 'g')) between 8 and 15 and left(regexp_replace(coalesce(${accounts.phone}, ''), '[^0-9]', '', 'g'), 1) <> '0'))`,
          sql`not exists (select 1 from ${leadContacts} blocked_contact where blocked_contact.organization_id = ${leads.organizationId} and blocked_contact.lead_id = ${leads.id} and blocked_contact.outreach_decision = 'blocked')`,
          sql`not exists (select 1 from ${conversations} prior where prior.organization_id = ${profile.organizationId} and (prior.person_id = ${eligibleRecipient.personId} or regexp_replace(coalesce(prior.provider_recipient_id, ''), '[^0-9]', '', 'g') = regexp_replace(coalesce(${accounts.phone}, ''), '[^0-9]', '', 'g')) and (prior.whatsapp_blocked = true or prior.status in ('open', 'pending', 'snoozed') or (prior.origin = 'prospecting' and prior.status <> 'resolved')))`,
          sql`not exists (select 1 from ${outboxEvents} where ${outboxEvents.organizationId} = ${profile.organizationId} and ${outboxEvents.eventType} = ${RANDOM_PROSPECTING_EVENT} and ${outboxEvents.idempotencyKey} = concat(${EVENT_PREFIX}::text, ${profile.id}::text, ':'::text, ${leads.id}::text) and ${outboxEvents.status} in ('pending', 'processing'))`,
          sql`not exists (select 1 from ${campaignDraftAudiences} inner join ${campaignDrafts} on ${campaignDrafts.id} = ${campaignDraftAudiences.campaignDraftId} and ${campaignDrafts.organizationId} = ${campaignDraftAudiences.organizationId} where ${campaignDraftAudiences.organizationId} = ${profile.organizationId} and ${campaignDraftAudiences.leadId} = ${leads.id} and ${campaignDrafts.status} = ${CAMPAIGN_DRAFT_STATUS.active})`)).orderBy(sql`random()`).for('update', { of: leads, skipLocked: true }).limit(1);
      if (!candidate) return { outcome: 'no_eligible_lead', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, localDate: sendDate, localTime: local.time, timeZone: profile.timeZone };
      if (!validPhone(candidate.phone)) return { outcome: 'invalid_phone', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, leadId: candidate.leadId, localDate: sendDate, timeZone: profile.timeZone };
      const template = profile.variants[Math.floor(Math.random() * profile.variants.length)];
      const bodyText = renderAssistantMessageTemplate(template, { firstName: candidate.personName ?? candidate.accountName, companyName: candidate.accountName, businessLine: candidate.businessLineName, senderName: profile.senderName, timeZone: profile.timeZone }).trim();
      if (!bodyText) return { outcome: 'empty_message_template', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, leadId: candidate.leadId, localDate: sendDate, timeZone: profile.timeZone };
      const recipientPhone = candidate.phone;
      const idempotencyKey = `${EVENT_PREFIX}${profile.id}:${candidate.leadId}`;
      const payload: RandomOutreachPayload = { organizationId: profile.organizationId, assistantProfileId: profile.id, actorUserId: profile.updatedByUserId, channelId: channel.id, leadId: candidate.leadId, leadContactId: candidate.leadContactId, bodyText, companyName: candidate.accountName, recipientPhone, localDate: sendDate };
      const [event] = await transaction.insert(outboxEvents).values({ organizationId: profile.organizationId, eventType: RANDOM_PROSPECTING_EVENT, aggregateType: 'assistant_profile', aggregateId: profile.id, idempotencyKey, payload, availableAt: targetAt }).onConflictDoNothing().returning({ id: outboxEvents.id });
      if (!event) return { outcome: 'reservation_conflict', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, leadId: candidate.leadId, localDate: sendDate, timeZone: profile.timeZone };
      await transaction.update(leads).set({ status: LEAD_STATUS.queued, updatedAt: now }).where(and(eq(leads.id, candidate.leadId), eq(leads.organizationId, profile.organizationId), inArray(leads.status, [LEAD_STATUS.new, LEAD_STATUS.ready])));
      await transaction.insert(leadStatusHistory).values({ organizationId: profile.organizationId, leadId: candidate.leadId, fromStatus: candidate.status, toStatus: LEAD_STATUS.queued, changedByUserId: profile.updatedByUserId });
      return { outcome: 'scheduled', organizationId: profile.organizationId, assistantProfileId: profile.id, channelId: channel.id, leadId: candidate.leadId, localDate: sendDate, localTime: local.time, timeZone: profile.timeZone, availableAt: targetAt.toISOString(), profileDailyLimit: profile.dailyLimit, profileUsed: usedProfile?.total ?? 0, profilePending: pendingProfile?.total ?? 0, channelDailyLimit: channel.dailyMessageLimit, channelUsed: usedChannel?.total ?? 0 };
    });
  }

  async prepareNext(): Promise<{ organizationId: string; actorUserId: string; actorCanManageAllLines: boolean; channelId: string; provider: 'evolution' | 'whatsapp_cloud_api'; providerChannelId: string; credentials: { ciphertext: string; iv: string; authTag: string }; recipientPhone: string; bodyText: string; companyName: string; messageId: string; conversationId: string; leadId: string; leadContactId: string | null; assistantProfileId: string; isReferral: boolean } | null> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload }).from(outboxEvents).where(and(eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending), sql`${outboxEvents.availableAt} <= now()`)).orderBy(outboxEvents.availableAt).for('update', { skipLocked: true }).limit(1);
      if (!event) return null;
      const payload = event.payload as RandomOutreachPayload;
      if (payload.organizationId !== event.organizationId || !payload.assistantProfileId || !payload.leadId || !payload.recipientPhone) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: 'SDR_RANDOM_PAYLOAD_INVALID' }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [profile] = await transaction.select({ enabled: assistantProfiles.enabled, outreachMode: assistantProfiles.outreachMode, direction: assistantProfiles.direction, businessLineId: assistantProfiles.businessLineId, timeZone: assistantProfiles.outreachTimeZone, windowStart: assistantProfiles.outreachWindowStart, windowEnd: assistantProfiles.outreachWindowEnd, dailyLimit: assistantProfiles.outreachDailyFirstContactLimit, allowSaturday: assistantProfiles.outreachAllowSaturday, allowSunday: assistantProfiles.outreachAllowSunday, respectHolidays: assistantProfiles.outreachRespectHolidayCalendar, variants: assistantProfiles.firstContactMessageVariants, updatedByUserId: assistantProfiles.updatedByUserId }).from(assistantProfiles).where(and(eq(assistantProfiles.id, payload.assistantProfileId), eq(assistantProfiles.organizationId, event.organizationId))).for('update').limit(1);
      const [channel] = await transaction.select({ id: messagingChannels.id, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, isActive: messagingChannels.isActive, operationMode: messagingChannels.operationMode, outboundProfileId: messagingChannels.outboundAssistantProfileId, replyProfileId: messagingChannels.outboundReplyAssistantProfileId, dailyLimit: messagingChannels.dailyMessageLimit, timeZone: messagingChannels.dailyLimitTimeZone, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag }).from(messagingChannels).where(and(eq(messagingChannels.id, payload.channelId), eq(messagingChannels.organizationId, event.organizationId))).for('update').limit(1);
      if (!profile?.enabled || (!payload.isReferral && profile.outreachMode !== 'random')) {
        await transaction.update(outboxEvents).set({ availableAt: new Date(Date.now() + RETRY_MS) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [lead] = await transaction.select({ id: leads.id, accountId: leads.accountId, accountName: accounts.name, personId: sql<string | null>`coalesce(${people.id}, ${leads.personId})`, phone: sql<string | null>`coalesce(${people.phone}, ${accounts.phone})`, personName: people.name, businessLineName: businessLines.name }).from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, leads.businessLineId), eq(businessLines.organizationId, leads.organizationId))).leftJoin(leadContacts, payload.leadContactId ? and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.id, payload.leadContactId), eq(leadContacts.outreachDecision, CONTACT_OUTREACH_DECISION.approved)) : and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), sql`false`)).leftJoin(people, and(eq(people.organizationId, leadContacts.organizationId), eq(people.id, leadContacts.personId))).where(and(eq(leads.id, payload.leadId), eq(leads.organizationId, event.organizationId), eq(leads.businessLineId, profile.businessLineId), eq(leads.status, LEAD_STATUS.queued), sql`regexp_replace(coalesce(${people.phone}, ${accounts.phone}, ''), '[^0-9]', '', 'g') = regexp_replace(${payload.recipientPhone}, '[^0-9]', '', 'g')`, sql`length(regexp_replace(coalesce(${people.phone}, ${accounts.phone}, ''), '[^0-9]', '', 'g')) between 8 and 15`, sql`left(regexp_replace(coalesce(${people.phone}, ${accounts.phone}, ''), '[^0-9]', '', 'g'), 1) <> '0'`, sql`not exists (select 1 from ${leadContacts} blocked_contact where blocked_contact.organization_id = ${leads.organizationId} and blocked_contact.lead_id = ${leads.id} and blocked_contact.outreach_decision = 'blocked')`)).for('update', { of: leads }).limit(1);
      const actor = profile.updatedByUserId ? await transaction.select({ role: authMember.role, memberId: authMember.id }).from(authMember).where(and(eq(authMember.organizationId, event.organizationId), eq(authMember.userId, profile.updatedByUserId))).limit(1) : [];
      const actorAuthorized = Boolean(actor[0] && hasOrganizationRole(actor[0].role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES));
      if (!channel?.isActive || channel.outboundProfileId !== payload.assistantProfileId || channel.operationMode === 'inbound' || !channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag || !lead || !actorAuthorized || !validPhone(lead.phone) || lead.phone?.replace(/\D/g, '') !== payload.recipientPhone.replace(/\D/g, '')) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: 'SDR_RANDOM_PREFLIGHT_BLOCKED' }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        if (lead) await transaction.update(leads).set({ status: LEAD_STATUS.ready, updatedAt: new Date() }).where(and(eq(leads.id, lead.id), eq(leads.organizationId, event.organizationId), eq(leads.status, LEAD_STATUS.queued)));
        return null;
      }
      const now = new Date();
      const local = localParts(now, profile.timeZone);
      const channelLocal = localParts(now, channel.timeZone);
      const prepareNextProcessedAtExpr = sql<Date | null>`coalesce(${outboxEvents.publishedAt}, nullif(${outboxEvents.payload}->>'sendStartedAt', '')::timestamptz)`;
      const [profileUsed] = await transaction.select({ total: count() }).from(outboxEvents).where(and(eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), sql`${outboxEvents.payload}->>'assistantProfileId' = ${payload.assistantProfileId}`, or(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing), and(eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.published), sql`(${prepareNextProcessedAtExpr} at time zone ${profile.timeZone})::date = ${local.date}`, sql`${prepareNextProcessedAtExpr} is not null`))));
      const [channelUsed] = await transaction.select({ total: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId))).where(and(eq(messages.organizationId, event.organizationId), eq(conversations.channelId, channel.id), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), ne(messages.deliveryState, CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE), sql`(${messages.occurredAt} at time zone ${channel.timeZone})::date = ${channelLocal.date}`));
      const [holiday] = profile.respectHolidays ? await transaction.select({ date: campaignNationalHolidays.date }).from(campaignNationalHolidays).where(and(eq(campaignNationalHolidays.countryCode, 'BR'), eq(campaignNationalHolidays.date, local.date))).limit(1) : [];
      const [noSendDate] = profile.respectHolidays ? await transaction.select({ date: campaignNoSendDates.date }).from(campaignNoSendDates).where(and(eq(campaignNoSendDates.organizationId, event.organizationId), eq(campaignNoSendDates.date, local.date))).limit(1) : [];
      const [lineMember] = actor[0] && !hasOrganizationRole(actor[0].role, ORGANIZATION_MANAGEMENT_ROLES) ? await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers).where(and(eq(businessLineMembers.organizationId, event.organizationId), eq(businessLineMembers.businessLineId, profile.businessLineId), eq(businessLineMembers.memberId, actor[0].memberId))).limit(1) : [actor[0] ? { memberId: actor[0].memberId } : undefined];
      const hours = await transaction.select({ dayOfWeek: channelBusinessHours.dayOfWeek, startTime: channelBusinessHours.startTime, endTime: channelBusinessHours.endTime }).from(channelBusinessHours).where(and(eq(channelBusinessHours.organizationId, event.organizationId), eq(channelBusinessHours.channelId, channel.id)));
      const allowedNow = local.time >= profile.windowStart && local.time < profile.windowEnd && allowedWeekday(now, profile.timeZone, profile.allowSaturday, profile.allowSunday) && !(profile.respectHolidays && (holiday || noSendDate)) && isWithinBusinessHours({ timeZone: channel.timeZone, businessHours: hours, at: now });
      if (!allowedNow || !lineMember || (profileUsed?.total ?? 0) >= profile.dailyLimit || (channelUsed?.total ?? 0) >= channel.dailyLimit) {
        await transaction.update(outboxEvents).set({ availableAt: new Date(now.getTime() + RETRY_MS) }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const externalConversationId = `prospecting:${payload.assistantProfileId}:${payload.leadId}`;
      const [existingConversation] = await transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, event.organizationId), eq(conversations.provider, channel.provider), eq(conversations.externalConversationId, externalConversationId))).for('update').limit(1);
      if (existingConversation) {
        await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.failed, lastErrorCode: 'SDR_RANDOM_DUPLICATE_CONVERSATION' }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      const [replyProfile] = channel.replyProfileId ? await transaction.select({ enabled: assistantProfiles.enabled }).from(assistantProfiles).where(and(eq(assistantProfiles.id, channel.replyProfileId), eq(assistantProfiles.organizationId, event.organizationId), eq(assistantProfiles.businessLineId, profile.businessLineId))).limit(1) : [];
      const recipientPhone = normalizedRecipientPhone(payload.recipientPhone);
      const [conversation] = await transaction.insert(conversations).values({ organizationId: event.organizationId, provider: channel.provider, externalConversationId, providerRecipientId: recipientPhone, origin: 'prospecting', channelId: channel.id, accountId: lead.accountId, personId: lead.personId, leadId: lead.id, status: 'open', automationMode: replyProfile?.enabled ? 'assistant' : 'paused', lastMessageAt: now }).returning({ id: conversations.id });
      if (!conversation) return null;
      const idempotencyKey = `${EVENT_PREFIX}${payload.assistantProfileId}:${payload.leadId}`;
      const [message] = await transaction.insert(messages).values({ organizationId: event.organizationId, conversationId: conversation.id, direction: 'outbound', actorType: 'assistant', bodyText: payload.bodyText, deliveryState: 'requested', idempotencyKey, occurredAt: now }).returning({ id: messages.id });
      if (!message) return null;
      await transaction.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.processing, availableAt: new Date(now.getTime() + LEASE_MS), attempts: sql`${outboxEvents.attempts}::int + 1`, payload: sql`jsonb_set(${outboxEvents.payload}, '{sendStartedAt}', to_jsonb(${now.toISOString()}::text), true)` }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.pending)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: event.organizationId, conversationId: conversation.id, occurredAt: now.toISOString() })})`);
      return { organizationId: event.organizationId, actorUserId: payload.actorUserId, actorCanManageAllLines: hasOrganizationRole(actor[0].role, ORGANIZATION_MANAGEMENT_ROLES), channelId: channel.id, provider: channel.provider as 'evolution' | 'whatsapp_cloud_api', providerChannelId: channel.providerChannelId, credentials: { ciphertext: channel.credentialsCiphertext, iv: channel.credentialsIv, authTag: channel.credentialsAuthTag }, recipientPhone: payload.recipientPhone, bodyText: payload.bodyText, companyName: lead.accountName, messageId: message.id, conversationId: conversation.id, leadId: lead.id, leadContactId: payload.leadContactId, assistantProfileId: payload.assistantProfileId, isReferral: payload.isReferral ?? false };
    });
  }

  async updatePendingMessageBody(input: { organizationId: string; conversationId: string; messageId: string; bodyText: string }): Promise<boolean> {
    const [message] = await database.update(messages).set({ bodyText: input.bodyText }).where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.deliveryState, 'requested'))).returning({ id: messages.id });
    return Boolean(message);
  }

  async finish(input: { organizationId: string; actorUserId: string; channelId: string; messageId: string; conversationId: string; leadId: string; assistantProfileId: string; deliveryState: 'accepted' | 'failed' | 'unknown'; externalMessageId: string | null; providerRejected?: boolean }): Promise<void> {
    await database.transaction(async (transaction) => {
      const idempotencyKey = `${EVENT_PREFIX}${input.assistantProfileId}:${input.leadId}`;
      const [event] = await transaction.update(outboxEvents).set({ status: input.deliveryState === 'accepted' ? CAMPAIGN_OUTBOX_STATUS.published : CAMPAIGN_OUTBOX_STATUS.failed, publishedAt: input.deliveryState === 'accepted' ? new Date() : null, lastErrorCode: input.deliveryState === 'accepted' ? null : 'SDR_RANDOM_DELIVERY_REQUIRES_REVIEW' }).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), eq(outboxEvents.idempotencyKey, idempotencyKey), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing))).returning({ id: outboxEvents.id });
      if (!event) return;
      const [message] = await transaction.update(messages).set({ deliveryState: input.deliveryState, externalMessageId: input.externalMessageId }).where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId))).returning({ id: messages.id });
      if (input.deliveryState === 'accepted') {
        const [updated] = await transaction.update(leads).set({ status: LEAD_STATUS.contacting, lastContactedAt: new Date(), updatedAt: new Date() }).where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.queued))).returning({ id: leads.id });
        if (updated) await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: input.leadId, fromStatus: LEAD_STATUS.queued, toStatus: LEAD_STATUS.contacting, changedByUserId: input.actorUserId });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorType: AUDIT_ACTOR_TYPE.system, action: 'sdr.random_first_contact_accepted', entityType: 'lead', entityId: input.leadId, afterState: { assistantProfileId: input.assistantProfileId, channelId: input.channelId, conversationId: input.conversationId, messageId: message?.id ?? input.messageId } });
      } else if (input.deliveryState === 'failed' || input.deliveryState === 'unknown') {
        const nextLeadStatus = input.deliveryState === 'failed' && input.providerRejected ? 'invalid_contact' : LEAD_STATUS.ready;
        const [updated] = await transaction.update(leads).set({ status: nextLeadStatus, updatedAt: new Date() }).where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.queued))).returning({ id: leads.id });
        if (updated) await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: input.leadId, fromStatus: LEAD_STATUS.queued, toStatus: nextLeadStatus, changedByUserId: input.actorUserId });
        if (nextLeadStatus === 'invalid_contact') await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorType: AUDIT_ACTOR_TYPE.system, action: 'sdr.random_first_contact_provider_rejected', entityType: 'lead', entityId: input.leadId, afterState: { assistantProfileId: input.assistantProfileId, channelId: input.channelId, conversationId: input.conversationId, messageId: message?.id ?? input.messageId } });
        await transaction.update(conversations).set({ status: 'resolved', externalConversationId: `failed:${input.conversationId}` }).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)));
        await transaction.update(outboxEvents).set({ idempotencyKey: event.id }).where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, input.organizationId)));
      }
    });
  }

  async defer(input: { organizationId: string; assistantProfileId: string; leadId: string }): Promise<void> {
    await database.update(outboxEvents).set({ status: CAMPAIGN_OUTBOX_STATUS.pending, availableAt: new Date(Date.now() + RETRY_MS), attempts: sql`greatest(${outboxEvents.attempts}::int - 1, 0)` }).where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, RANDOM_PROSPECTING_EVENT), eq(outboxEvents.idempotencyKey, `${EVENT_PREFIX}${input.assistantProfileId}:${input.leadId}`), eq(outboxEvents.status, CAMPAIGN_OUTBOX_STATUS.processing)));
  }
}
