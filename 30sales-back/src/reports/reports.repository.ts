import { Injectable } from '@nestjs/common';
import { and, asc, count, countDistinct, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, lte, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { database } from '../db';
import { assistantRuns, businessLineMembers, businessLines, channelAssistantScheduleExceptions, channelBusinessHours, conversations, handoffs, inboxReplyAssessments, leadStatusHistory, leads, messageAttachments, messages, messagingChannels, opportunities, pipelines, pipelineStages } from '../db/schema';
import { member, user as authUser } from '../db/auth-schema';
import { LEAD_STATUS } from '../leads/constants';
import { ASSISTANT_RUN_STATUSES } from '../agents/assistant-runtime.constants';
import { businessMinutesBetween, isDuringBusinessTime, localDateAt } from '../channels/channel-business-time';
import { AiUsagePointDto, AiUsageReportDto, DailyActivityPointDto, DailyActivityReportDto, DailyActivityRepositoryQueryDto, ForecastReportDto, ForecastReportRepositoryQueryDto, ForecastReportRowDto, FunnelReportDto, FunnelReportForecastValueDto, FunnelReportPipelineValueDto, FunnelReportRepositoryQueryDto, FunnelReportSellerDto, FunnelReportStageAgingDto, FunnelReportStageDto, LeadCohortPointDto, MonthlyContactTrendDto, MonthlyContactTrendRepositoryQueryDto, MonthlyContactTrendSeriesDto, ResponseWaitReportDto, ResponseWaitRepositoryQueryDto, SalesTrendPointDto } from './reports.dto';

const terminalStages = ['won', 'lost'] as const;
const [wonStage, lostStage] = terminalStages;
const operationTimeZone = 'America/Sao_Paulo';
const reportQueryBatchSize = 3;

function operationDateBoundary(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  const localNoonAsUtc = new Date(Date.UTC(year, month - 1, day, 12));
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: operationTimeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(localNoonAsUtc);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((item) => item.type === type)?.value);
  const offset = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second')) - localNoonAsUtc.getTime();
  return new Date(Date.UTC(year, month - 1, day) - offset);
}

function addCalendarDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function runQueriesInBatches<const Queries extends readonly PromiseLike<unknown>[]>(queries: Queries, batchSize: number, enabledIndexes?: ReadonlySet<number>): Promise<{ [Index in keyof Queries]: Awaited<Queries[Index]> }> {
  const results: unknown[] = queries.map(() => []);
  const selectedQueries = queries.flatMap((query, index) => enabledIndexes && !enabledIndexes.has(index) ? [] : [{ index, query }]);
  for (let offset = 0; offset < selectedQueries.length; offset += batchSize) {
    const batch = selectedQueries.slice(offset, offset + batchSize);
    const batchResults = await Promise.all(batch.map(({ query }) => query));
    batch.forEach(({ index }, batchIndex) => { results[index] = batchResults[batchIndex]; });
  }
  return results as { [Index in keyof Queries]: Awaited<Queries[Index]> };
}

@Injectable()
export class ReportsRepository {
  async responseWait(input: ResponseWaitRepositoryQueryDto): Promise<ResponseWaitReportDto> {
    const rangeStart = operationDateBoundary(input.query.from);
    const now = new Date();
    const conversationOwner = alias(authUser, 'response_wait_conversation_owner');
    const [events, schedules, exceptions, channelRows] = await runQueriesInBatches([
      database.select({ conversationId: conversations.id, ownerUserId: conversations.ownerUserId, ownerName: conversationOwner.name, conversationStatus: conversations.status, channelId: messagingChannels.id, channelName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber, timeZone: messagingChannels.dailyLimitTimeZone, direction: messages.direction, actorUserId: messages.actorUserId, actorName: authUser.name, occurredAt: messages.occurredAt, replyAssessmentOutcome: inboxReplyAssessments.outcome })
        .from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .leftJoin(inboxReplyAssessments, and(eq(inboxReplyAssessments.inboundMessageId, messages.id), eq(inboxReplyAssessments.organizationId, messages.organizationId)))
        .leftJoin(authUser, eq(authUser.id, messages.actorUserId)).leftJoin(conversationOwner, eq(conversationOwner.id, conversations.ownerUserId))
        .where(and(eq(messages.organizationId, input.organizationId), eq(conversations.conversationType, 'direct'), eq(conversations.automationMode, 'human'), inArray(messages.direction, ['inbound', 'outbound']), gte(messages.occurredAt, new Date(rangeStart.getTime() - 24 * 60 * 60 * 1000)), lte(messages.occurredAt, now), input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]), sql`((${messages.direction} = 'inbound' and ${messages.actorType} = 'contact') or (${messages.direction} = 'outbound' and ${messages.actorType} = 'user' and ${messages.deliveryState} in ('accepted', 'delivered', 'read')))`))
        .orderBy(messages.occurredAt, messages.id),
      database.select({ channelId: channelBusinessHours.channelId, dayOfWeek: channelBusinessHours.dayOfWeek, startTime: channelBusinessHours.startTime, endTime: channelBusinessHours.endTime }).from(channelBusinessHours)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, channelBusinessHours.channelId), eq(messagingChannels.organizationId, channelBusinessHours.organizationId)))
        .where(and(eq(channelBusinessHours.organizationId, input.organizationId), input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]))),
      database.select({ channelId: channelAssistantScheduleExceptions.channelId, localDate: channelAssistantScheduleExceptions.localDate, assistantEnabled: channelAssistantScheduleExceptions.assistantEnabled, startTime: channelAssistantScheduleExceptions.startTime, endTime: channelAssistantScheduleExceptions.endTime, endDayOffset: channelAssistantScheduleExceptions.endDayOffset }).from(channelAssistantScheduleExceptions)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, channelAssistantScheduleExceptions.channelId), eq(messagingChannels.organizationId, channelAssistantScheduleExceptions.organizationId)))
        .where(and(eq(channelAssistantScheduleExceptions.organizationId, input.organizationId), gte(channelAssistantScheduleExceptions.localDate, addCalendarDays(input.query.from, -8)), lte(channelAssistantScheduleExceptions.localDate, addCalendarDays(now.toISOString().slice(0, 10), 2)), input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]))),
      database.select({ channelId: messagingChannels.id, channelName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber, responseSlaAttentionMinutes: messagingChannels.responseSlaAttentionMinutes, responseSlaOverdueMinutes: messagingChannels.responseSlaOverdueMinutes }).from(messagingChannels).where(and(eq(messagingChannels.organizationId, input.organizationId), isNull(messagingChannels.deletedAt), input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]))),
    ] as const, reportQueryBatchSize);
    type Row = { attendantUserId: string | null; attendantName: string | null; channelId: string; channelName: string; phoneNumber: string; attentionThresholdMinutes: number; overdueThresholdMinutes: number; answered: number[]; current: number[]; noBusinessHours: boolean };
    const channelById = new Map(channelRows.map((channel) => [channel.channelId, channel]));
    const hoursByChannel = new Map<string, Array<{ dayOfWeek: number; startTime: string; endTime: string }>>();
    for (const hour of schedules) hoursByChannel.set(hour.channelId, [...(hoursByChannel.get(hour.channelId) ?? []), hour]);
    const exceptionsByChannel = new Map<string, Array<{ localDate: string; assistantEnabled: boolean; startTime: string | null; endTime: string | null; endDayOffset: number | null }>>();
    for (const exception of exceptions) exceptionsByChannel.set(exception.channelId, [...(exceptionsByChannel.get(exception.channelId) ?? []), exception]);
    const eventGroups = new Map<string, typeof events>();
    for (const event of events) eventGroups.set(event.conversationId, [...(eventGroups.get(event.conversationId) ?? []), event]);
    const aggregate = new Map<string, Row>();
    const channelsWithoutHours = new Set<string>();
    const keyFor = (channelId: string, userId: string | null) => `${channelId}:${userId ?? 'unassigned'}`;
    const getRow = (channelId: string, userId: string | null, name: string | null, channelName: string, phoneNumber: string, noHours: boolean) => {
      const key = keyFor(channelId, userId);
      let row = aggregate.get(key);
      if (!row) { const channel = channelById.get(channelId); row = { attendantUserId: userId, attendantName: name, channelId, channelName, phoneNumber, attentionThresholdMinutes: channel?.responseSlaAttentionMinutes ?? 15, overdueThresholdMinutes: channel?.responseSlaOverdueMinutes ?? 30, answered: [], current: [], noBusinessHours: noHours }; aggregate.set(key, row); }
      return row;
    };
    for (const group of eventGroups.values()) {
      let waitingSince: Date | null = null;
      const channelId = group[0].channelId;
      const schedule = hoursByChannel.get(channelId) ?? [];
      const channelName = group[0].channelName;
      const phoneNumber = group[0].phoneNumber;
      const timeZone = group[0].timeZone;
      const hasHours = schedule.length > 0;
      for (const event of group) {
        if (event.direction === 'inbound') {
          if (event.replyAssessmentOutcome === 'resolved') { waitingSince = null; continue; }
          const localDate = localDateAt(event.occurredAt, timeZone);
          const inPeriod = localDate >= input.query.from && localDate <= input.query.to;
          if (!inPeriod) waitingSince = null;
          else if (!hasHours) channelsWithoutHours.add(channelId);
          else if (isDuringBusinessTime(event.occurredAt, schedule, timeZone, exceptionsByChannel.get(channelId))) waitingSince = event.occurredAt;
        } else if (waitingSince) {
          const minutes = businessMinutesBetween(waitingSince, event.occurredAt, schedule, timeZone, exceptionsByChannel.get(channelId)) ?? 0;
          if (hasHours) getRow(channelId, event.actorUserId, event.actorName, channelName, phoneNumber, false).answered.push(minutes);
          waitingSince = null;
        }
      }
      const last = group[group.length - 1];
      if (waitingSince && last.direction === 'inbound' && ['open', 'pending'].includes(last.conversationStatus)) {
        const localDate = localDateAt(waitingSince, timeZone);
        if (localDate >= input.query.from && localDate <= input.query.to) {
          getRow(channelId, last.ownerUserId, last.ownerName, channelName, phoneNumber, !hasHours);
          if (hasHours) getRow(channelId, last.ownerUserId, last.ownerName, channelName, phoneNumber, false).current.push(businessMinutesBetween(waitingSince, now, schedule, timeZone, exceptionsByChannel.get(channelId)) ?? 0);
        }
      }
    }
    for (const channel of channelRows) if (channelsWithoutHours.has(channel.channelId)) getRow(channel.channelId, null, null, channel.channelName, channel.phoneNumber, true);
    const rows = [...aggregate.values()].map((row) => {
      const sorted = [...row.answered].sort((left, right) => left - right);
      const middle = Math.floor(sorted.length / 2);
      return { attendantUserId: row.attendantUserId, attendantName: row.attendantName, channelId: row.channelId, channelName: row.channelName, phoneNumber: row.phoneNumber, attentionThresholdMinutes: row.attentionThresholdMinutes, overdueThresholdMinutes: row.overdueThresholdMinutes, answeredCount: sorted.length, averageWaitMinutes: sorted.length ? sorted.reduce((sum, value) => sum + value, 0) / sorted.length : null, medianWaitMinutes: sorted.length ? (sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) : null, waitingCount: row.current.length, attentionCount: row.current.filter((value) => value >= row.attentionThresholdMinutes && value < row.overdueThresholdMinutes).length, overdueCount: row.current.filter((value) => value >= row.overdueThresholdMinutes).length, averageCurrentWaitMinutes: row.current.length ? row.current.reduce((sum, value) => sum + value, 0) / row.current.length : null, oldestCurrentWaitMinutes: row.current.length ? Math.max(...row.current) : null, noBusinessHours: row.noBusinessHours };
    });
    return new ResponseWaitReportDto(input.query.from, input.query.to, rows, now.toISOString());
  }

  async monthlyContactTrend(input: MonthlyContactTrendRepositoryQueryDto): Promise<MonthlyContactTrendDto> {
    const firstDate = `${input.month}-01`;
    const [year, month] = input.month.split('-').map(Number);
    const utcStart = new Date(Date.UTC(year, month - 1, 1) - 24 * 60 * 60 * 1000);
    const utcEnd = new Date(Date.UTC(year, month, 1) + 24 * 60 * 60 * 1000);
    const priorMessage = alias(messages, 'monthly_prior_conversation_message');
    const priorHistory = exists(database.select({ id: priorMessage.id }).from(priorMessage)
      .where(and(eq(priorMessage.organizationId, input.organizationId), eq(priorMessage.conversationId, conversations.id), inArray(priorMessage.direction, ['inbound', 'outbound']), lt(priorMessage.occurredAt, messages.occurredAt))));
    const eligibleOutboundActivity = (message: typeof messages) => sql`(${message.direction} = 'outbound' and ${message.actorType} in ('user', 'assistant') and (${message.deliveryState} in ('accepted', 'delivered', 'read') or ${message.providerMetadata}->'evolution'->>'source' = 'provider_echo'))`;
    const activityQuery = database.select({
      channelId: messagingChannels.id,
      ownerUserId: messagingChannels.activityOwnerUserId,
      ownerName: authUser.name,
      date: sql<string>`to_char((${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date, 'YYYY-MM-DD')`,
      newConversations: sql<number>`count(distinct ${conversations.id}) filter (where not ${priorHistory})::int`,
      messagesSent: sql<number>`count(${messages.id})::int`,
      outboundAudioDurationMs: sql<number>`coalesce(sum(${messageAttachments.audioDurationMs}) filter (where ${messageAttachments.mediaType} = 'audio'), 0)::int`,
      conversationIds: sql<string[]>`array_agg(distinct ${conversations.id})`,
    }).from(messages)
      .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId), eq(conversations.conversationType, 'direct')))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(authUser, eq(authUser.id, messagingChannels.activityOwnerUserId))
      .leftJoin(messageAttachments, and(eq(messageAttachments.organizationId, messages.organizationId), eq(messageAttachments.messageId, messages.id)))
      .where(and(
        eq(messages.organizationId, input.organizationId),
        gte(messages.occurredAt, utcStart),
        lt(messages.occurredAt, utcEnd),
        eligibleOutboundActivity(messages),
        sql`(${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date >= ${firstDate}::date`,
        sql`(${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date < (${firstDate}::date + interval '1 month')`,
        eq(messagingChannels.organizationId, input.organizationId),
        isNull(messagingChannels.deletedAt),
        input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]),
      ))
      .groupBy(messagingChannels.id, messagingChannels.activityOwnerUserId, authUser.name, sql`(${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date`)
      .orderBy(sql`(${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date`);
    const [channels, activity] = await Promise.all([
      database.select({ channelId: messagingChannels.id, channelName: messagingChannels.displayName, phoneNumber: messagingChannels.phoneNumber, ownerUserId: messagingChannels.activityOwnerUserId, ownerName: authUser.name, dailyContactGoal: messagingChannels.dailyContactGoal, localDate: sql<string>`to_char((now() at time zone ${messagingChannels.dailyLimitTimeZone})::date, 'YYYY-MM-DD')` })
        .from(messagingChannels).leftJoin(authUser, eq(authUser.id, messagingChannels.activityOwnerUserId))
        .where(and(eq(messagingChannels.organizationId, input.organizationId), isNull(messagingChannels.deletedAt), input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds]))),
      activityQuery,
    ]);
    const daysInMonth = new Date(Date.UTC(Number(input.month.slice(0, 4)), Number(input.month.slice(5, 7)), 0)).getUTCDate();
    const lastDate = `${input.month}-${String(daysInMonth).padStart(2, '0')}`;
    const dateList = Array.from({ length: daysInMonth }, (_, index) => `${input.month}-${String(index + 1).padStart(2, '0')}`);
    const owners = new Map<string, { ownerUserId: string | null; ownerName: string | null; channelName: string | null; throughDate: string; channels: Array<{ channelName: string; phoneNumber: string }>; dailyContactGoal: number | null; metrics: Map<string, { newConversations: number; messagesSent: number; outboundAudioDurationMs: number; conversationIds: Set<string> }> }>();
    for (const channel of channels) {
      const key = channel.ownerUserId ?? `channel:${channel.channelId}`;
      const existing = owners.get(key);
      if (existing) {
        existing.channels.push({ channelName: channel.channelName, phoneNumber: channel.phoneNumber });
        existing.throughDate = existing.throughDate > channel.localDate ? existing.throughDate : channel.localDate;
        existing.dailyContactGoal = existing.dailyContactGoal === null || channel.dailyContactGoal === null ? null : existing.dailyContactGoal + channel.dailyContactGoal;
      } else owners.set(key, { ownerUserId: channel.ownerUserId, ownerName: channel.ownerName, channelName: channel.ownerUserId ? null : channel.channelName, throughDate: channel.localDate > lastDate ? lastDate : channel.localDate, channels: [{ channelName: channel.channelName, phoneNumber: channel.phoneNumber }], dailyContactGoal: channel.dailyContactGoal, metrics: new Map() });
    }
    for (const row of activity) {
      const key = row.ownerUserId ?? `channel:${row.channelId}`;
      const owner = owners.get(key);
      if (owner) {
        const current = owner.metrics.get(row.date) ?? { newConversations: 0, messagesSent: 0, outboundAudioDurationMs: 0, conversationIds: new Set<string>() };
        current.newConversations += Number(row.newConversations);
        current.messagesSent += Number(row.messagesSent);
        current.outboundAudioDurationMs += Number(row.outboundAudioDurationMs);
        for (const conversationId of row.conversationIds ?? []) current.conversationIds.add(conversationId);
        owner.metrics.set(row.date, current);
      }
    }
    const series = [...owners.entries()].map(([seriesId, owner]) => {
      const seenContacts = new Set<string>();
      const points = dateList.map((date) => {
        const metrics = owner.metrics.get(date) ?? { newConversations: 0, messagesSent: 0, outboundAudioDurationMs: 0, conversationIds: new Set<string>() };
        for (const conversationId of metrics.conversationIds) seenContacts.add(conversationId);
        return { date, newConversations: metrics.newConversations, messagesSent: metrics.messagesSent, outboundAudioDurationMs: metrics.outboundAudioDurationMs, contactsToday: metrics.conversationIds.size, contactsThisMonth: seenContacts.size };
      });
      return new MonthlyContactTrendSeriesDto(seriesId, owner.ownerUserId, owner.ownerName, owner.channelName, owner.throughDate < firstDate ? firstDate : owner.throughDate > lastDate ? lastDate : owner.throughDate, owner.channels.length, owner.channels, owner.dailyContactGoal, points);
    });
    return new MonthlyContactTrendDto(input.month, series, new Date().toISOString());
  }

  async dailyActivity(input: DailyActivityRepositoryQueryDto): Promise<DailyActivityReportDto> {
    const priorMessage = alias(messages, 'prior_activity_message');
    const priorConversationMessage = alias(messages, 'prior_conversation_message');
    const eligibleOutboundActivity = (message: typeof messages | typeof priorMessage) => sql`(${message.direction} = 'outbound' and ${message.actorType} in ('user', 'assistant') and (${message.deliveryState} in ('accepted', 'delivered', 'read') or ${message.providerMetadata}->'evolution'->>'source' = 'provider_echo'))`;
    const activityDate = (message: typeof messages | typeof priorMessage) => input.date
      ? sql`(${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = ${input.date}::date`
      : sql`(${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date = (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date`;
    const monthActivityDate = (message: typeof messages) => input.date
      ? sql`(${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date >= date_trunc('month', ${input.date}::date)::date and (${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date <= ${input.date}::date`
      : sql`(${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date >= date_trunc('month', now() at time zone ${messagingChannels.dailyLimitTimeZone})::date and (${message.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date <= (now() at time zone ${messagingChannels.dailyLimitTimeZone})::date`;
    const priorActivity = exists(database.select({ id: priorMessage.id }).from(priorMessage)
      .where(and(eq(priorMessage.organizationId, input.organizationId), eq(priorMessage.conversationId, conversations.id), eligibleOutboundActivity(priorMessage), sql`(${priorMessage.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date < (${messages.occurredAt} at time zone ${messagingChannels.dailyLimitTimeZone})::date`)));
    const priorConversationHistory = exists(database.select({ id: priorConversationMessage.id }).from(priorConversationMessage)
      .where(and(eq(priorConversationMessage.organizationId, input.organizationId), eq(priorConversationMessage.conversationId, conversations.id), inArray(priorConversationMessage.direction, ['inbound', 'outbound']), lt(priorConversationMessage.occurredAt, messages.occurredAt))));
    const rows = await database.select({
      channelId: messagingChannels.id,
      channelName: messagingChannels.displayName,
      phoneNumber: messagingChannels.phoneNumber,
      ownerUserId: messagingChannels.activityOwnerUserId,
      ownerName: authUser.name,
      newContacts: sql<number>`count(distinct ${conversations.id}) filter (where ${messages.id} is not null and ${eligibleOutboundActivity(messages)} and ${activityDate(messages)} and not ${priorActivity})::int`,
      continuations: sql<number>`count(distinct ${conversations.id}) filter (where ${messages.id} is not null and ${eligibleOutboundActivity(messages)} and ${activityDate(messages)} and ${priorActivity})::int`,
      contactsToday: sql<number>`count(distinct ${conversations.id}) filter (where ${messages.id} is not null and ${activityDate(messages)} and ${eligibleOutboundActivity(messages)})::int`,
      contactsThisMonth: sql<number>`count(distinct ${conversations.id}) filter (where ${messages.id} is not null)::int`,
      newConversationsToday: sql<number>`count(distinct ${conversations.id}) filter (where ${messages.id} is not null and ${activityDate(messages)} and ${eligibleOutboundActivity(messages)} and not ${priorConversationHistory})::int`,
      messagesExchangedToday: sql<number>`count(${messages.id}) filter (where ${messages.id} is not null and ${activityDate(messages)} and ${eligibleOutboundActivity(messages)})::int`,
      outboundAudioCountToday: sql<number>`count(${messageAttachments.id}) filter (where ${eligibleOutboundActivity(messages)} and ${messageAttachments.mediaType} = 'audio' and ${activityDate(messages)})::int`,
      outboundAudioDurationCountToday: sql<number>`count(${messageAttachments.id}) filter (where ${eligibleOutboundActivity(messages)} and ${messageAttachments.mediaType} = 'audio' and ${messageAttachments.audioDurationMs} is not null and ${activityDate(messages)})::int`,
      outboundAudioDurationMsToday: sql<number>`coalesce(sum(${messageAttachments.audioDurationMs}) filter (where ${eligibleOutboundActivity(messages)} and ${messageAttachments.mediaType} = 'audio' and ${activityDate(messages)}), 0)::int`,
      dailyNewContactGoal: messagingChannels.dailyNewContactGoal,
      dailyContinuationGoal: messagingChannels.dailyContinuationGoal,
      dailyContactGoal: messagingChannels.dailyContactGoal,
      monthlyContactGoal: messagingChannels.monthlyContactGoal,
      date: input.date
        ? sql<string>`to_char(${input.date}::date, 'YYYY-MM-DD')`
        : sql<string>`to_char((now() at time zone ${messagingChannels.dailyLimitTimeZone})::date, 'YYYY-MM-DD')`,
    }).from(messagingChannels)
      .leftJoin(authUser, eq(authUser.id, messagingChannels.activityOwnerUserId))
      .leftJoin(conversations, and(eq(conversations.organizationId, messagingChannels.organizationId), eq(conversations.channelId, messagingChannels.id), eq(conversations.conversationType, 'direct')))
      .leftJoin(messages, and(eq(messages.organizationId, conversations.organizationId), eq(messages.conversationId, conversations.id), eq(messages.direction, 'outbound'), eligibleOutboundActivity(messages), monthActivityDate(messages)))
      .leftJoin(messageAttachments, and(eq(messageAttachments.organizationId, messages.organizationId), eq(messageAttachments.messageId, messages.id)))
      .where(and(eq(messagingChannels.organizationId, input.organizationId), isNull(messagingChannels.deletedAt), input.userId ? eq(messagingChannels.activityOwnerUserId, input.userId) : undefined, input.businessLineIds === null ? undefined : inArray(messagingChannels.businessLineId, [...input.businessLineIds])))
      .groupBy(messagingChannels.id, authUser.name)
      .orderBy(authUser.name, messagingChannels.displayName);
    return new DailyActivityReportDto(input.date ?? null, rows.map((row) => new DailyActivityPointDto(row.channelId, row.channelName, row.phoneNumber, row.ownerUserId, row.ownerName, Number(row.newContacts), Number(row.continuations), row.dailyNewContactGoal, row.dailyContinuationGoal, row.date, Number(row.contactsToday), Number(row.contactsThisMonth), row.dailyContactGoal, row.monthlyContactGoal, Number(row.newConversationsToday), Number(row.messagesExchangedToday), Number(row.outboundAudioDurationMsToday), Number(row.outboundAudioCountToday), Number(row.outboundAudioDurationCountToday))), new Date().toISOString());
  }

  async isActiveBusinessLine(organizationId: string, businessLineId: string): Promise<boolean> {
    const [line] = await database.select({ id: businessLines.id }).from(businessLines)
      .where(and(eq(businessLines.organizationId, organizationId), eq(businessLines.id, businessLineId), eq(businessLines.status, 'active'))).limit(1);
    return Boolean(line);
  }

  async listAccessibleBusinessLineIds(organizationId: string, userId: string): Promise<string[]> {
    const rows = await database.select({ id: businessLines.id }).from(businessLineMembers)
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .innerJoin(member, and(eq(member.id, businessLineMembers.memberId), eq(member.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(member.userId, userId), eq(businessLines.status, 'active')));
    return rows.map(({ id }) => id);
  }

  private opportunityLineScope(input: FunnelReportRepositoryQueryDto) {
    if (input.businessLineIds === null) return undefined;
    return exists(database.select({ id: pipelines.id }).from(pipelines)
      .where(and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, input.organizationId), inArray(pipelines.businessLineId, [...input.businessLineIds]))));
  }

  private handoffLineScope(input: FunnelReportRepositoryQueryDto) {
    if (input.businessLineIds === null) return undefined;
    return exists(database.select({ id: opportunities.id }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .where(and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, input.organizationId), inArray(pipelines.businessLineId, [...input.businessLineIds]))));
  }

  private assistantLineScope(input: FunnelReportRepositoryQueryDto) {
    if (input.businessLineIds === null) return undefined;
    return exists(database.select({ id: conversations.id }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, assistantRuns.conversationId), eq(conversations.organizationId, input.organizationId), inArray(messagingChannels.businessLineId, [...input.businessLineIds]))));
  }

  private leadLineScope(input: FunnelReportRepositoryQueryDto) {
    return input.businessLineIds === null ? undefined : inArray(leads.businessLineId, [...input.businessLineIds]);
  }

  async aiUsage(input: FunnelReportRepositoryQueryDto): Promise<AiUsageReportDto> {
    const from = sql<Date>`(${input.query.from}::date::timestamp at time zone 'America/Sao_Paulo')`;
    const toExclusive = sql<Date>`((${input.query.to}::date + 1)::timestamp at time zone 'America/Sao_Paulo')`;
    const day = sql<string>`to_char(date_trunc('day', ${assistantRuns.startedAt} at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD')`;
    const rows = await database.select({
      date: day,
      operation: assistantRuns.operation,
      status: assistantRuns.status,
      runCount: count(),
      averageLatencyMs: sql<number | null>`avg(${assistantRuns.latencyMs})::float8`,
      latencySampleCount: count(assistantRuns.latencyMs),
      estimatedCostUsd: sql<string | null>`sum(${assistantRuns.estimatedCostUsd}) filter (where ${assistantRuns.status} = ${ASSISTANT_RUN_STATUSES.completed})::text`,
      unpricedRunCount: sql<number>`count(*) filter (where ${assistantRuns.status} = ${ASSISTANT_RUN_STATUSES.completed} and ${assistantRuns.estimatedCostUsd} is null)::int`,
      audioDurationMs: sql<number>`coalesce(sum(${assistantRuns.audioDurationMs}), 0)::int`,
      inputTokens: sql<number>`coalesce(sum(${assistantRuns.usageInputTokens}) filter (where ${assistantRuns.status} = ${ASSISTANT_RUN_STATUSES.completed}), 0)::int`,
      outputTokens: sql<number>`coalesce(sum(${assistantRuns.usageOutputTokens}) filter (where ${assistantRuns.status} = ${ASSISTANT_RUN_STATUSES.completed}), 0)::int`,
    }).from(assistantRuns)
      .where(and(eq(assistantRuns.organizationId, input.organizationId), gte(assistantRuns.startedAt, from), lt(assistantRuns.startedAt, toExclusive), this.assistantLineScope(input)))
      .groupBy(day, assistantRuns.operation, assistantRuns.status)
      .orderBy(day, assistantRuns.operation, assistantRuns.status);
    return new AiUsageReportDto(input.query.from, input.query.to, rows.map((row) => new AiUsagePointDto(
      row.date, row.operation, row.status, Number(row.runCount), row.averageLatencyMs, Number(row.latencySampleCount),
      row.estimatedCostUsd, Number(row.unpricedRunCount), Number(row.audioDurationMs), Number(row.inputTokens), Number(row.outputTokens),
    )), new Date().toISOString());
  }

  async funnel(input: FunnelReportRepositoryQueryDto): Promise<FunnelReportDto> {
    const from = operationDateBoundary(input.query.from);
    const toExclusive = operationDateBoundary(addCalendarDays(input.query.to, 1));
    const tenant = and(eq(opportunities.organizationId, input.organizationId), this.opportunityLineScope(input));
    const open = and(tenant, notInArray(opportunities.stage, [...terminalStages]));
    const seller = alias(authUser, 'funnel_opportunity_owner');
    const stageAgeInDays = sql<number>`greatest(0, floor(extract(epoch from (now() - ${opportunities.stageChangedAt})) / 86400))`;
    const firstActivityAt = sql<Date | null>`(
      select min(first_activity.occurred_at) from (
        select activity.occurred_at from activities activity
        where activity.organization_id = ${handoffs.organizationId}
          and activity.opportunity_id = ${handoffs.opportunityId}
          and activity.type in ('call', 'meeting', 'email', 'message')
          and activity.occurred_at >= ${handoffs.acceptedAt}
        union all
        select message.occurred_at from messages message
        inner join conversations conversation on conversation.id = message.conversation_id and conversation.organization_id = message.organization_id
        where conversation.organization_id = ${handoffs.organizationId}
          and conversation.opportunity_id = ${handoffs.opportunityId}
          and message.direction = 'outbound' and message.actor_type = 'user'
          and message.delivery_state in ('accepted', 'delivered', 'read')
          and message.occurred_at >= ${handoffs.acceptedAt}
      ) first_activity
    )`;
    const cohortDate = sql<string>`to_char(date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD')`;
    const [stageRows, pipelineValueRows, forecastRows, openRows, withoutNextActionRows, overdueRows, createdRows, closedRows, wonAmountRows, lossReasonRows, handoffResponseRows, leadStatusRows, leadCreatedRows, leadTrendRows, opportunityTrendRows, closedTrendRows, cohortLeadRows, cohortResponseRows, cohortConvertedToSdrRows, cohortOpportunityRows, sellerRows] = await runQueriesInBatches([
      database.select({
        stage: opportunities.stage,
        pipelineStageKey: opportunities.pipelineStageKey,
        pipelineStageName: pipelineStages.name,
        count: count(),
        upTo7DaysCount: sql<number>`count(*) filter (where ${stageAgeInDays} <= 7)::int`,
        days8To14Count: sql<number>`count(*) filter (where ${stageAgeInDays} between 8 and 14)::int`,
        days15To30Count: sql<number>`count(*) filter (where ${stageAgeInDays} between 15 and 30)::int`,
        over30DaysCount: sql<number>`count(*) filter (where ${stageAgeInDays} > 30)::int`,
      }).from(opportunities).leftJoin(pipelineStages, and(eq(pipelineStages.organizationId, opportunities.organizationId), eq(pipelineStages.pipelineId, opportunities.pipelineId), eq(pipelineStages.key, opportunities.pipelineStageKey))).where(open).groupBy(opportunities.stage, opportunities.pipelineStageKey, pipelineStages.name),
      database.select({ stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, pipelineStageName: pipelineStages.name, currency: sql<string>`${opportunities.currency}`, amount: sql<string | null>`sum(${opportunities.amount})::text`, opportunityCount: count() }).from(opportunities)
        .leftJoin(pipelineStages, and(eq(pipelineStages.organizationId, opportunities.organizationId), eq(pipelineStages.pipelineId, opportunities.pipelineId), eq(pipelineStages.key, opportunities.pipelineStageKey)))
        .where(and(open, isNotNull(opportunities.amount), isNotNull(opportunities.currency)))
        .groupBy(opportunities.stage, opportunities.pipelineStageKey, pipelineStages.name, opportunities.currency),
      database.select({ category: opportunities.forecastCategory, currency: opportunities.currency, amount: sql<string | null>`sum(${opportunities.amount})::text`, opportunityCount: count() }).from(opportunities)
        .where(and(open, gte(opportunities.estimatedCloseDate, input.query.from), lte(opportunities.estimatedCloseDate, input.query.to), isNotNull(opportunities.amount), isNotNull(opportunities.currency)))
        .groupBy(opportunities.forecastCategory, opportunities.currency),
      database.select({ count: count(), withoutValueCount: sql<number>`count(*) filter (where ${opportunities.amount} is null or ${opportunities.currency} is null)::int` }).from(opportunities).where(open),
      database.select({ count: count() }).from(opportunities).where(and(open, isNull(opportunities.nextActionAt))),
      database.select({ count: count() }).from(opportunities).where(and(open, lt(opportunities.nextActionAt, new Date()))),
      database.select({ count: count() }).from(opportunities).where(and(tenant, gte(opportunities.createdAt, from), lt(opportunities.createdAt, toExclusive))),
      database.select({ stage: opportunities.stage, count: count() }).from(opportunities).where(and(tenant, gte(opportunities.closedAt, from), lt(opportunities.closedAt, toExclusive), inArray(opportunities.stage, [...terminalStages]))).groupBy(opportunities.stage),
      database.select({ currency: opportunities.currency, amount: sql<string>`coalesce(sum(${opportunities.amount}), 0)::text` }).from(opportunities).where(and(tenant, eq(opportunities.stage, 'won'), gte(opportunities.closedAt, from), lt(opportunities.closedAt, toExclusive), sql`${opportunities.currency} is not null`)).groupBy(opportunities.currency),
      database.select({ category: sql<string>`coalesce(${opportunities.lossReasonCategory}::text, 'uncategorized')`, count: count() }).from(opportunities).where(and(tenant, eq(opportunities.stage, 'lost'), gte(opportunities.closedAt, from), lt(opportunities.closedAt, toExclusive))).groupBy(sql`coalesce(${opportunities.lossReasonCategory}::text, 'uncategorized')`),
      database.select({ acceptedCount: count(), firstActivityCount: sql<number>`count(${firstActivityAt})::int`, averageMinutes: sql<number | null>`avg(extract(epoch from (${firstActivityAt} - ${handoffs.acceptedAt})) / 60)::float8` })
        .from(handoffs)
        .where(and(eq(handoffs.organizationId, input.organizationId), gte(handoffs.acceptedAt, from), lt(handoffs.acceptedAt, toExclusive), this.handoffLineScope(input))),
      database.select({ status: leads.status, count: count() }).from(leads).where(and(eq(leads.organizationId, input.organizationId), this.leadLineScope(input))).groupBy(leads.status),
      database.select({ count: count() }).from(leads).where(and(eq(leads.organizationId, input.organizationId), this.leadLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive))),
      database.select({ date: sql<string>`to_char(date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD')`, count: count() }).from(leads)
        .where(and(eq(leads.organizationId, input.organizationId), this.leadLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive))).groupBy(sql`date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ date: sql<string>`to_char(date_trunc('day', ${opportunities.createdAt} at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD')`, count: count() }).from(opportunities)
        .where(and(tenant, gte(opportunities.createdAt, from), lt(opportunities.createdAt, toExclusive))).groupBy(sql`date_trunc('day', ${opportunities.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ date: sql<string>`to_char(date_trunc('day', ${opportunities.closedAt} at time zone 'America/Sao_Paulo'), 'YYYY-MM-DD')`, stage: opportunities.stage, count: count() }).from(opportunities)
        .where(and(tenant, gte(opportunities.closedAt, from), lt(opportunities.closedAt, toExclusive), inArray(opportunities.stage, [...terminalStages])))
        .groupBy(sql`date_trunc('day', ${opportunities.closedAt} at time zone 'America/Sao_Paulo')`, opportunities.stage),
      database.select({ date: cohortDate, count: count() }).from(leads)
        .where(and(eq(leads.organizationId, input.organizationId), this.leadLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive)))
        .groupBy(sql`date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ date: cohortDate, count: countDistinct(leadStatusHistory.leadId) }).from(leadStatusHistory)
        .innerJoin(leads, and(eq(leads.id, leadStatusHistory.leadId), eq(leads.organizationId, leadStatusHistory.organizationId)))
        .where(and(eq(leadStatusHistory.organizationId, input.organizationId), this.leadLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive), gte(leadStatusHistory.changedAt, leads.createdAt), lt(leadStatusHistory.changedAt, toExclusive), inArray(leadStatusHistory.toStatus, [LEAD_STATUS.responded, LEAD_STATUS.convertedToSdr])))
        .groupBy(sql`date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ date: cohortDate, count: countDistinct(leadStatusHistory.leadId) }).from(leadStatusHistory)
        .innerJoin(leads, and(eq(leads.id, leadStatusHistory.leadId), eq(leads.organizationId, leadStatusHistory.organizationId)))
        .where(and(eq(leadStatusHistory.organizationId, input.organizationId), this.leadLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive), gte(leadStatusHistory.changedAt, leads.createdAt), lt(leadStatusHistory.changedAt, toExclusive), eq(leadStatusHistory.toStatus, LEAD_STATUS.convertedToSdr)))
        .groupBy(sql`date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ date: cohortDate, count: countDistinct(leads.id) }).from(leads)
        .innerJoin(opportunities, and(eq(opportunities.leadId, leads.id), eq(opportunities.organizationId, leads.organizationId)))
        .where(and(eq(leads.organizationId, input.organizationId), this.leadLineScope(input), this.opportunityLineScope(input), gte(leads.createdAt, from), lt(leads.createdAt, toExclusive), gte(opportunities.createdAt, leads.createdAt), lt(opportunities.createdAt, toExclusive)))
        .groupBy(sql`date_trunc('day', ${leads.createdAt} at time zone 'America/Sao_Paulo')`),
      database.select({ ownerUserId: opportunities.ownerUserId, ownerName: seller.name, openCount: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost'))::int`, openWithoutNextActionCount: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.nextActionAt} is null)::int`, overdueNextActionCount: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.nextActionAt} < now())::int`, wonInPeriodCount: sql<number>`count(*) filter (where ${opportunities.stage} = 'won' and ${opportunities.closedAt} >= ${from} and ${opportunities.closedAt} < ${toExclusive})::int`, lostInPeriodCount: sql<number>`count(*) filter (where ${opportunities.stage} = 'lost' and ${opportunities.closedAt} >= ${from} and ${opportunities.closedAt} < ${toExclusive})::int` }).from(opportunities)
        .leftJoin(seller, eq(seller.id, opportunities.ownerUserId)).where(tenant).groupBy(opportunities.ownerUserId, seller.name),
    ] as const, reportQueryBatchSize, input.query.section === undefined ? undefined : new Set(
      input.query.section === 'overview' ? [3, 4, 5, 6, 7, 8, 10, 14, 15, 20]
        : input.query.section === 'leads' ? [11, 12, 13, 16, 17, 18, 19]
          : [0, 1, 2, 9],
    ));
    const closedCount = (stage: 'won' | 'lost') => Number(closedRows.find((row) => row.stage === stage)?.count ?? 0);
    const trends = new Map<string, { leads: number; opportunities: number; won: number; lost: number }>();
    const trendFor = (date: string) => {
      const existing = trends.get(date);
      if (existing) return existing;
      const created = { leads: 0, opportunities: 0, won: 0, lost: 0 };
      trends.set(date, created);
      return created;
    };
    for (const row of leadTrendRows) trendFor(row.date).leads = Number(row.count);
    for (const row of opportunityTrendRows) trendFor(row.date).opportunities = Number(row.count);
    for (const row of closedTrendRows) {
      const trend = trendFor(row.date);
      if (row.stage === wonStage) trend.won = Number(row.count);
      if (row.stage === lostStage) trend.lost = Number(row.count);
    }
    const salesTrend = [...trends.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, item]) => new SalesTrendPointDto(date, item.leads, item.opportunities, item.won, item.lost));
    const cohorts = new Map<string, { leadCount: number; respondedCount: number; convertedToSdrCount: number; opportunityCount: number }>();
    const cohortFor = (date: string) => {
      const existing = cohorts.get(date);
      if (existing) return existing;
      const created = { leadCount: 0, respondedCount: 0, convertedToSdrCount: 0, opportunityCount: 0 };
      cohorts.set(date, created);
      return created;
    };
    for (const row of cohortLeadRows) cohortFor(row.date).leadCount = Number(row.count);
    for (const row of cohortResponseRows) cohortFor(row.date).respondedCount = Number(row.count);
    for (const row of cohortConvertedToSdrRows) cohortFor(row.date).convertedToSdrCount = Number(row.count);
    for (const row of cohortOpportunityRows) cohortFor(row.date).opportunityCount = Number(row.count);
    const reportEnd = new Date(`${input.query.to}T00:00:00.000Z`);
    const rate = (numerator: number, denominator: number) => denominator ? Number(((numerator / denominator) * 100).toFixed(1)) : 0;
    const leadCohorts = [...cohorts.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([date, cohort]) => {
      const cohortStart = new Date(`${date}T00:00:00.000Z`);
      const ageDays = Math.max(0, Math.floor((reportEnd.getTime() - cohortStart.getTime()) / 86_400_000));
      return new LeadCohortPointDto(date, ageDays, cohort.leadCount, cohort.respondedCount, cohort.convertedToSdrCount, cohort.opportunityCount,
        rate(cohort.respondedCount, cohort.leadCount), rate(cohort.convertedToSdrCount, cohort.leadCount), rate(cohort.opportunityCount, cohort.leadCount));
    });
    return new FunnelReportDto(
      input.query.from,
      input.query.to,
      Number(openRows[0]?.count ?? 0),
      Number(openRows[0]?.withoutValueCount ?? 0),
      Number(withoutNextActionRows[0]?.count ?? 0),
      Number(overdueRows[0]?.count ?? 0),
      stageRows.map((row) => new FunnelReportStageDto(row.stage, row.pipelineStageKey, row.pipelineStageName, Number(row.count))),
      stageRows.map((row) => new FunnelReportStageAgingDto(row.stage, row.pipelineStageKey, row.pipelineStageName, Number(row.upTo7DaysCount), Number(row.days8To14Count), Number(row.days15To30Count), Number(row.over30DaysCount))),
      pipelineValueRows.map((row) => new FunnelReportPipelineValueDto(row.stage, row.pipelineStageKey, row.pipelineStageName, row.currency, row.amount ?? '0', Number(row.opportunityCount))),
      forecastRows.map((row) => new FunnelReportForecastValueDto(row.category, row.currency ?? 'BRL', row.amount ?? '0', Number(row.opportunityCount))),
      Number(createdRows[0]?.count ?? 0),
      closedCount('won'),
      closedCount('lost'),
      wonAmountRows.filter((row): row is { currency: string; amount: string } => row.currency !== null),
      lossReasonRows.map((row) => ({ category: row.category, count: Number(row.count) })),
      Number(handoffResponseRows[0]?.acceptedCount ?? 0),
      Number(handoffResponseRows[0]?.firstActivityCount ?? 0),
      Number(handoffResponseRows[0]?.acceptedCount ?? 0) - Number(handoffResponseRows[0]?.firstActivityCount ?? 0),
      handoffResponseRows[0]?.averageMinutes ?? null,
      leadStatusRows.map((row) => ({ status: row.status, count: Number(row.count) })),
      Number(leadCreatedRows[0]?.count ?? 0),
      salesTrend,
      leadCohorts,
      sellerRows.map((row) => new FunnelReportSellerDto(row.ownerUserId, row.ownerName, Number(row.openCount), Number(row.openWithoutNextActionCount), Number(row.overdueNextActionCount), Number(row.wonInPeriodCount), Number(row.lostInPeriodCount))),
      new Date().toISOString(),
    );
  }

  async forecast(input: ForecastReportRepositoryQueryDto): Promise<ForecastReportDto> {
    const owner = alias(authUser, 'forecast_opportunity_owner');
    const periodStart = input.query.granularity === 'week'
      ? sql<string>`to_char(date_trunc('week', ${opportunities.estimatedCloseDate}::timestamp)::date, 'YYYY-MM-DD')`
      : sql<string>`to_char(date_trunc('month', ${opportunities.estimatedCloseDate}::timestamp)::date, 'YYYY-MM-DD')`;
    const conditions = and(
      eq(opportunities.organizationId, input.organizationId),
      input.businessLineIds === null ? undefined : exists(database.select({ id: pipelines.id }).from(pipelines)
        .where(and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, input.organizationId), inArray(pipelines.businessLineId, [...input.businessLineIds])))),
      notInArray(opportunities.stage, [...terminalStages]),
      gte(opportunities.estimatedCloseDate, input.query.from),
      lte(opportunities.estimatedCloseDate, input.query.to),
    );
    const amount = sql<string | null>`(sum(${opportunities.amount}) filter (where ${opportunities.amount} is not null and ${opportunities.currency} is not null))::text`;
    const countValued = sql<number>`count(*) filter (where ${opportunities.amount} is not null and ${opportunities.currency} is not null)::int`;
    const [summaryCounts, summaryRows] = await Promise.all([
      database.select({ opportunityCount: count(), valuedOpportunityCount: countValued }).from(opportunities).where(conditions),
      database.select({ category: opportunities.forecastCategory, currency: opportunities.currency, amount, opportunityCount: count() }).from(opportunities)
        .where(conditions).groupBy(opportunities.forecastCategory, opportunities.currency)
        .orderBy(opportunities.forecastCategory, opportunities.currency),
    ]);
    const groupedKeys = database.select({ periodStart, ownerUserId: opportunities.ownerUserId, ownerName: owner.name, category: opportunities.forecastCategory, currency: opportunities.currency })
      .from(opportunities).leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(conditions)
      .groupBy(periodStart, opportunities.ownerUserId, owner.name, opportunities.forecastCategory, opportunities.currency).as('forecast_grouped_rows');
    const [countResult] = await database.select({ total: count() }).from(groupedKeys);
    const rowAmount = sql<string | null>`(sum(${opportunities.amount}) filter (where ${opportunities.amount} is not null and ${opportunities.currency} is not null))::text`;
    const groupedRows = database.select({ periodStart, ownerUserId: opportunities.ownerUserId, ownerName: owner.name, category: opportunities.forecastCategory, currency: opportunities.currency, amount: rowAmount, opportunityCount: count() })
      .from(opportunities).leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(conditions)
      .groupBy(periodStart, opportunities.ownerUserId, owner.name, opportunities.forecastCategory, opportunities.currency);
    const direction = input.query.sortDirection === 'asc' ? asc : desc;
    const orderedRows = input.query.sortBy === 'ownerName'
      ? groupedRows.orderBy(direction(owner.name), asc(periodStart), asc(opportunities.ownerUserId), asc(opportunities.forecastCategory), asc(opportunities.currency))
      : input.query.sortBy === 'category'
        ? groupedRows.orderBy(direction(opportunities.forecastCategory), asc(periodStart), asc(owner.name), asc(opportunities.ownerUserId), asc(opportunities.currency))
        : input.query.sortBy === 'currency'
          ? groupedRows.orderBy(direction(opportunities.currency), asc(periodStart), asc(owner.name), asc(opportunities.ownerUserId), asc(opportunities.forecastCategory))
          : input.query.sortBy === 'amount'
            ? groupedRows.orderBy(direction(rowAmount), asc(periodStart), asc(owner.name), asc(opportunities.ownerUserId), asc(opportunities.forecastCategory), asc(opportunities.currency))
            : input.query.sortBy === 'opportunityCount'
              ? groupedRows.orderBy(direction(count()), asc(periodStart), asc(owner.name), asc(opportunities.ownerUserId), asc(opportunities.forecastCategory), asc(opportunities.currency))
              : groupedRows.orderBy(direction(periodStart), asc(owner.name), asc(opportunities.ownerUserId), asc(opportunities.forecastCategory), asc(opportunities.currency));
    const rows = await orderedRows.limit(input.query.limit).offset(input.query.offset);
    const opportunityCount = Number(summaryCounts[0]?.opportunityCount ?? 0);
    const valuedOpportunityCount = Number(summaryCounts[0]?.valuedOpportunityCount ?? 0);
    const total = Number(countResult?.total ?? 0);
    return new ForecastReportDto(input.query.from, input.query.to, input.query.granularity,
      rows.map((row) => new ForecastReportRowDto(row.periodStart, row.ownerUserId, row.ownerName, row.category, row.currency, row.amount, Number(row.opportunityCount))),
      { opportunityCount, valuedOpportunityCount, unvaluedOpportunityCount: opportunityCount - valuedOpportunityCount, byCategoryCurrency: summaryRows.map((row) => ({ category: row.category, currency: row.currency, amount: row.amount, opportunityCount: Number(row.opportunityCount) })) },
      { offset: input.query.offset, limit: input.query.limit, total, hasNextPage: input.query.offset + rows.length < total }, new Date().toISOString());
  }
}
