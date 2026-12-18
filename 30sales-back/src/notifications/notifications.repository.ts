import { Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, exists, gt, inArray, isNotNull, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { database } from '../db';
import { accounts, activities, businessLineMembers, businessLines, channelAssistantScheduleExceptions, channelBusinessHours, closerEvents, conversations, handoffs, inboxReplyAssessments, leads, messages, messagingChannels, opportunities, people, pipelines, tasks, userNotifications } from '../db/schema';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { PLATFORM_ROLE } from '../auth/authorization.constants';
import { MarkAllUserNotificationsReadDto, MarkUserNotificationReadDto, UserNotificationDto, UserNotificationsListDto, UserNotificationsPageDto, userNotificationTypeValues } from './notifications.dto';
import { USER_NOTIFICATION_TYPE } from './notifications.constants';
import { businessMinutesBetween } from '../channels/channel-business-time';

const opportunityLead = alias(leads, 'notification_opportunity_lead');

@Injectable()
export class NotificationsRepository {
  private readonly logger = new Logger(NotificationsRepository.name);

  async list(input: UserNotificationsListDto): Promise<UserNotificationsPageDto> {
    const taskLineAccess = input.canManageAll ? undefined : exists(database.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, leads.businessLineId), eq(authMember.userId, input.userId), eq(businessLines.status, 'active'))));
    const opportunityLineAccess = input.canManageAll ? undefined : exists(database.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, opportunityLead.businessLineId), eq(authMember.userId, input.userId), eq(businessLines.status, 'active'))));
    const channelLineAccess = input.canManageAll ? undefined : exists(database.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, messagingChannels.businessLineId), eq(authMember.userId, input.userId), eq(businessLines.status, 'active'))));
    const assistantQuotaTypes = [USER_NOTIFICATION_TYPE.assistantOpenAiQuotaExhausted, USER_NOTIFICATION_TYPE.assistantAnthropicQuotaExhausted];
    const conversationTypes = [USER_NOTIFICATION_TYPE.handoffRequested, USER_NOTIFICATION_TYPE.messageDeliveryFailed, USER_NOTIFICATION_TYPE.mediaDownloadFailed, USER_NOTIFICATION_TYPE.conversationAssigned, USER_NOTIFICATION_TYPE.conversationResponseSlaOverdue, USER_NOTIFICATION_TYPE.leadNoResponse10d, ...assistantQuotaTypes];
    const opportunityTypes = [USER_NOTIFICATION_TYPE.handoffAccepted, USER_NOTIFICATION_TYPE.handoffReturned, USER_NOTIFICATION_TYPE.opportunityAssigned, USER_NOTIFICATION_TYPE.opportunityNoActivity14d, USER_NOTIFICATION_TYPE.opportunityStageStale21d];
    const closerEventTypes = [USER_NOTIFICATION_TYPE.closerEventSlaOverdue, USER_NOTIFICATION_TYPE.closerEventSlaEscalated];
    const closerEventAccess = and(
      inArray(userNotifications.notificationType, closerEventTypes),
      isNotNull(closerEvents.id),
      or(isNotNull(closerEvents.opportunityId), isNotNull(closerEvents.conversationId)),
      or(isNull(closerEvents.opportunityId), opportunityLineAccess),
      or(isNull(closerEvents.conversationId), channelLineAccess),
    );
    const lineAccess = input.canManageAll ? undefined : or(
      and(inArray(userNotifications.notificationType, [USER_NOTIFICATION_TYPE.taskOverdue, USER_NOTIFICATION_TYPE.taskReminderOneHour, USER_NOTIFICATION_TYPE.taskReminderThirtyMinutes, USER_NOTIFICATION_TYPE.taskReminderOneMinute]), taskLineAccess),
      and(inArray(userNotifications.notificationType, conversationTypes), channelLineAccess),
      and(eq(userNotifications.notificationType, USER_NOTIFICATION_TYPE.channelDisconnected), channelLineAccess),
      and(inArray(userNotifications.notificationType, opportunityTypes), opportunityLineAccess),
      closerEventAccess,
    );
    const visibility = and(eq(userNotifications.organizationId, input.organizationId), eq(userNotifications.recipientUserId, input.userId), isNull(userNotifications.readAt), ne(userNotifications.notificationType, USER_NOTIFICATION_TYPE.inboxNewMessage), lineAccess);
    const rows = await database.select({
      id: userNotifications.id,
      notificationType: userNotifications.notificationType,
      conversationId: sql<string | null>`coalesce(${userNotifications.conversationId}, ${closerEvents.conversationId})`,
      taskId: userNotifications.taskId,
      handoffId: userNotifications.handoffId,
      opportunityId: userNotifications.opportunityId,
      channelId: userNotifications.channelId,
      taskTitle: tasks.title,
      eventType: closerEvents.eventType,
      summary: sql<string>`case when ${userNotifications.notificationType} in ('task_overdue', 'task_reminder_1h', 'task_reminder_30m', 'task_reminder_1m') then coalesce(${tasks.title}, '') when ${userNotifications.notificationType} in ('inbox_new_message', 'handoff_requested', 'message_delivery_failed', 'media_download_failed', 'conversation_assigned', 'conversation_response_sla_overdue', 'lead_no_response_10d', 'assistant_openai_quota_exhausted', 'assistant_anthropic_quota_exhausted') then coalesce(${people.name}, ${accounts.name}, '') when ${userNotifications.notificationType} in ('handoff_accepted', 'opportunity_assigned', 'opportunity_no_activity_14d', 'opportunity_stage_stale_21d') then coalesce(${opportunities.name}, '') when ${userNotifications.notificationType} = 'handoff_returned' then coalesce(${handoffs.returnReason}, '') when ${userNotifications.notificationType} = 'channel_disconnected' then coalesce(${messagingChannels.displayName}, '') else ${closerEvents.summary} end`,
      accountName: accounts.name,
      contactName: people.name,
      contactPhone: people.phone,
      messagePreview: sql<string | null>`case when ${userNotifications.notificationType} = 'inbox_new_message' then (select nullif(left(trim(${messages.bodyText}), 180), '') from ${messages} where ${messages.organizationId} = ${userNotifications.organizationId} and ${messages.conversationId} = ${userNotifications.conversationId} and ${messages.direction} = 'inbound' and ${messages.createdAt} <= ${userNotifications.createdAt} order by ${messages.createdAt} desc, ${messages.id} desc limit 1) else null end`,
      dueAt: sql<Date | null>`coalesce(${closerEvents.dueAt}, ${tasks.dueAt})`,
      createdAt: userNotifications.createdAt,
    }).from(userNotifications)
      .leftJoin(closerEvents, and(eq(closerEvents.id, userNotifications.closerEventId), eq(closerEvents.organizationId, userNotifications.organizationId)))
      .leftJoin(tasks, and(eq(tasks.id, userNotifications.taskId), eq(tasks.organizationId, userNotifications.organizationId)))
      .leftJoin(leads, and(eq(leads.id, tasks.leadId), eq(leads.organizationId, tasks.organizationId)))
      .leftJoin(handoffs, and(eq(handoffs.id, userNotifications.handoffId), eq(handoffs.organizationId, userNotifications.organizationId)))
      .leftJoin(opportunities, and(eq(opportunities.id, sql`coalesce(${userNotifications.opportunityId}, ${handoffs.opportunityId}, ${closerEvents.opportunityId})`), eq(opportunities.organizationId, userNotifications.organizationId)))
      .leftJoin(opportunityLead, and(eq(opportunityLead.id, opportunities.leadId), eq(opportunityLead.organizationId, opportunities.organizationId)))
      .leftJoin(conversations, and(eq(conversations.id, sql`coalesce(${userNotifications.conversationId}, ${closerEvents.conversationId})`), eq(conversations.organizationId, userNotifications.organizationId)))
      .leftJoin(accounts, and(eq(accounts.id, sql`coalesce(${conversations.accountId}, ${leads.accountId}, ${opportunityLead.accountId}, ${opportunities.accountId})`), eq(accounts.organizationId, userNotifications.organizationId)))
      .leftJoin(people, and(eq(people.id, sql`coalesce(${conversations.personId}, ${leads.personId}, ${opportunityLead.personId}, ${opportunities.primaryPersonId})`), eq(people.organizationId, userNotifications.organizationId)))
      .leftJoin(messagingChannels, and(eq(messagingChannels.id, sql`coalesce(${userNotifications.channelId}, ${conversations.channelId})`), eq(messagingChannels.organizationId, userNotifications.organizationId)))
      .where(visibility)
      .orderBy(desc(userNotifications.createdAt), desc(userNotifications.id)).limit(input.limit);
    const [count] = await database.select({ total: sql<number>`count(*)::int` }).from(userNotifications)
      .leftJoin(tasks, and(eq(tasks.id, userNotifications.taskId), eq(tasks.organizationId, userNotifications.organizationId)))
      .leftJoin(leads, and(eq(leads.id, tasks.leadId), eq(leads.organizationId, tasks.organizationId)))
      .leftJoin(handoffs, and(eq(handoffs.id, userNotifications.handoffId), eq(handoffs.organizationId, userNotifications.organizationId)))
      .leftJoin(closerEvents, and(eq(closerEvents.id, userNotifications.closerEventId), eq(closerEvents.organizationId, userNotifications.organizationId)))
      .leftJoin(opportunities, and(eq(opportunities.id, sql`coalesce(${userNotifications.opportunityId}, ${handoffs.opportunityId}, ${closerEvents.opportunityId})`), eq(opportunities.organizationId, userNotifications.organizationId)))
      .leftJoin(opportunityLead, and(eq(opportunityLead.id, opportunities.leadId), eq(opportunityLead.organizationId, opportunities.organizationId)))
      .leftJoin(conversations, and(eq(conversations.id, sql`coalesce(${userNotifications.conversationId}, ${closerEvents.conversationId})`), eq(conversations.organizationId, userNotifications.organizationId)))
      .leftJoin(messagingChannels, and(eq(messagingChannels.id, sql`coalesce(${userNotifications.channelId}, ${conversations.channelId})`), eq(messagingChannels.organizationId, userNotifications.organizationId)))
      .where(visibility);
    const data = rows.flatMap((row) => {
      const notificationType = userNotificationTypeValues.find((value) => value === row.notificationType);
      const dueAt = row.dueAt ? new Date(row.dueAt.toString()).toISOString() : null;
      return (row.conversationId || row.taskId || row.handoffId || row.opportunityId || row.channelId) && notificationType ? [new UserNotificationDto(row.id, notificationType, row.conversationId, row.taskId, row.handoffId, row.opportunityId, row.channelId, row.taskTitle, row.eventType, row.summary, row.accountName, row.contactName, row.contactPhone, row.messagePreview, dueAt, row.createdAt.toISOString())] : [];
    });
    return new UserNotificationsPageDto(data, count?.total ?? 0);
  }

  async notifyAssistantProviderQuotaExhausted(input: { organizationId: string; conversationId: string; provider: 'openai' | 'anthropic' }): Promise<void> {
    await database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations).where(and(
        eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId),
      )).limit(1);
      if (!conversation) return;
      const recipients = await transaction.select({ userId: authMember.userId }).from(authMember).where(and(
        eq(authMember.organizationId, input.organizationId),
        sql`${authMember.role} ~ '(^|,)(owner|admin|manager)(,|$)'`,
      ));
      const platformSuperAdmins = await transaction.select({ userId: authUser.id }).from(authUser)
        .where(eq(authUser.platformRole, PLATFORM_ROLE.superAdmin));
      const recipientUserIds = [...new Set([...recipients.map(({ userId }) => userId), ...platformSuperAdmins.map(({ userId }) => userId)])];
      if (!recipientUserIds.length) return;
      const dailyIdempotencyKey = `assistant-provider-quota:${input.provider}:${new Date().toISOString().slice(0, 10)}`;
      await transaction.insert(userNotifications).values(recipientUserIds.map((userId) => ({
        organizationId: input.organizationId,
        recipientUserId: userId,
        conversationId: conversation.id,
        notificationType: input.provider === 'openai' ? USER_NOTIFICATION_TYPE.assistantOpenAiQuotaExhausted : USER_NOTIFICATION_TYPE.assistantAnthropicQuotaExhausted,
        idempotencyKey: dailyIdempotencyKey,
      }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
    });
  }

  async processOverdueConversationResponseNotifications(limitPerOrganization = 500): Promise<number> {
    const organizations = await database.selectDistinct({ organizationId: conversations.organizationId }).from(conversations)
      .where(and(eq(conversations.conversationType, 'direct'), eq(conversations.automationMode, 'human'), inArray(conversations.status, ['open', 'pending'])));
    let createdCount = 0;
    for (const { organizationId } of organizations) {
      const waitingMessageId = sql<string | null>`(
        select inbound.id from messages inbound
        where inbound.organization_id = ${organizationId}
          and inbound.conversation_id = ${conversations.id}
          and inbound.direction = 'inbound'
          and not exists (
            select 1 from inbox_reply_assessments assessment
            where assessment.organization_id = inbound.organization_id
              and assessment.conversation_id = inbound.conversation_id
              and assessment.inbound_message_id = inbound.id
              and assessment.outcome = 'resolved'
          )
          and not exists (
            select 1 from messages outbound
            where outbound.organization_id = inbound.organization_id
              and outbound.conversation_id = inbound.conversation_id
              and outbound.direction = 'outbound'
              and outbound.actor_type = 'user'
              and (outbound.delivery_state in ('accepted', 'delivered', 'read') or outbound.provider_metadata->'evolution'->>'source' = 'provider_echo')
              and (outbound.occurred_at > inbound.occurred_at or (outbound.occurred_at = inbound.occurred_at and outbound.id > inbound.id))
          )
        order by inbound.occurred_at desc, inbound.id desc limit 1
      )`;
      const alreadyNotified = notExists(database.select({ id: userNotifications.id }).from(userNotifications).where(and(
        eq(userNotifications.organizationId, conversations.organizationId),
        eq(userNotifications.conversationId, conversations.id),
        eq(userNotifications.notificationType, USER_NOTIFICATION_TYPE.conversationResponseSlaOverdue),
        sql`${userNotifications.idempotencyKey} = 'response-sla-overdue:' || ${waitingMessageId}`,
      )));
      const candidates = await database.select({
        conversationId: conversations.id,
        ownerUserId: conversations.ownerUserId,
        channelId: messagingChannels.id,
        messageId: waitingMessageId,
        waitingSince: sql<Date | null>`(select inbound.occurred_at from messages inbound where inbound.organization_id = ${organizationId} and inbound.id = ${waitingMessageId})`.mapWith((value) => value == null ? null : value instanceof Date ? value : new Date(String(value))),
        timeZone: messagingChannels.dailyLimitTimeZone,
        attentionMinutes: messagingChannels.responseSlaAttentionMinutes,
        overdueMinutes: messagingChannels.responseSlaOverdueMinutes,
      }).from(conversations)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .where(and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.conversationType, 'direct'),
          eq(conversations.automationMode, 'human'),
          inArray(conversations.status, ['open', 'pending']),
          isNotNull(conversations.channelId),
          sql`${waitingMessageId} is not null`,
          alreadyNotified,
        ))
        .orderBy(asc(sql`(select inbound.occurred_at from messages inbound where inbound.organization_id = ${organizationId} and inbound.id = ${waitingMessageId})`))
        .limit(limitPerOrganization);
      if (!candidates.length) continue;
      const channelIds = [...new Set(candidates.map(({ channelId }) => channelId))];
      const hours = await database.select({ channelId: channelBusinessHours.channelId, dayOfWeek: channelBusinessHours.dayOfWeek, startTime: channelBusinessHours.startTime, endTime: channelBusinessHours.endTime }).from(channelBusinessHours)
        .where(and(eq(channelBusinessHours.organizationId, organizationId), inArray(channelBusinessHours.channelId, channelIds)));
      const exceptions = await database.select({ channelId: channelAssistantScheduleExceptions.channelId, localDate: channelAssistantScheduleExceptions.localDate, assistantEnabled: channelAssistantScheduleExceptions.assistantEnabled, startTime: channelAssistantScheduleExceptions.startTime, endTime: channelAssistantScheduleExceptions.endTime, endDayOffset: channelAssistantScheduleExceptions.endDayOffset }).from(channelAssistantScheduleExceptions)
        .where(and(eq(channelAssistantScheduleExceptions.organizationId, organizationId), inArray(channelAssistantScheduleExceptions.channelId, channelIds)));
      const hoursByChannel = new Map<string, typeof hours>();
      const exceptionsByChannel = new Map<string, typeof exceptions>();
      for (const row of hours) hoursByChannel.set(row.channelId, [...(hoursByChannel.get(row.channelId) ?? []), row]);
      for (const row of exceptions) exceptionsByChannel.set(row.channelId, [...(exceptionsByChannel.get(row.channelId) ?? []), row]);
      const overdue: typeof candidates = [];
      for (const candidate of candidates) {
        if (!candidate.messageId || !candidate.waitingSince) continue;
        const waitingSinceMilliseconds = candidate.waitingSince.getTime();
        if (!Number.isFinite(waitingSinceMilliseconds)) {
          this.logger.error(JSON.stringify({ event: 'response_sla_candidate_skipped', reason: 'invalid_waiting_timestamp', organizationId, conversationId: candidate.conversationId, channelId: candidate.channelId }));
          continue;
        }
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: candidate.timeZone }).format(new Date(waitingSinceMilliseconds));
        } catch (error) {
          this.logger.error(JSON.stringify({ event: 'response_sla_candidate_skipped', reason: 'invalid_channel_time_zone', organizationId, conversationId: candidate.conversationId, channelId: candidate.channelId, timeZone: candidate.timeZone, errorType: error instanceof Error ? error.name.slice(0, 80) : 'UnknownError', errorMessage: error instanceof Error ? error.message.slice(0, 240) : 'Unknown error' }));
          continue;
        }
        try {
          const minutes = businessMinutesBetween(candidate.waitingSince, new Date(), hoursByChannel.get(candidate.channelId) ?? [], candidate.timeZone, (exceptionsByChannel.get(candidate.channelId) ?? []).map((row) => ({ ...row, localDate: String(row.localDate) })));
          if (minutes !== null && minutes >= candidate.overdueMinutes) overdue.push(candidate);
        } catch (error) {
          this.logger.error(JSON.stringify({ event: 'response_sla_candidate_evaluation_failed', organizationId, conversationId: candidate.conversationId, channelId: candidate.channelId, timeZone: candidate.timeZone, errorType: error instanceof Error ? error.name.slice(0, 80) : 'UnknownError', errorMessage: error instanceof Error ? error.message.slice(0, 240) : 'Unknown error', errorStack: error instanceof Error ? error.stack?.slice(0, 2000) : undefined }));
        }
      }
      if (!overdue.length) continue;
      const managers = await database.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, organizationId), sql`${authMember.role} ~ '(^|,)(owner|admin|manager)(,|$)'`));
      const ownerIds = [...new Set(overdue.flatMap(({ ownerUserId }) => ownerUserId ? [ownerUserId] : []))];
      const owners = ownerIds.length ? await database.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, organizationId), inArray(authMember.userId, ownerIds))) : [];
      const ownerMemberships = new Set(owners.map(({ userId }) => userId));
      const managerIds = managers.map(({ userId }) => userId);
      const values = overdue.flatMap((candidate) => [...new Set([...managerIds, ...(candidate.ownerUserId && ownerMemberships.has(candidate.ownerUserId) ? [candidate.ownerUserId] : [])])].map((recipientUserId) => ({
        organizationId,
        recipientUserId,
        conversationId: candidate.conversationId,
        notificationType: USER_NOTIFICATION_TYPE.conversationResponseSlaOverdue,
        idempotencyKey: `response-sla-overdue:${candidate.messageId}`,
      })));
      if (values.length) createdCount += (await database.insert(userNotifications).values(values)
        .onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id })).length;
    }
    return createdCount;
  }

  async processOverdueTaskNotifications(limit = 100): Promise<number> {
    const organizations = await database.selectDistinct({ organizationId: authMember.organizationId }).from(authMember);
    let createdCount = 0;
    for (const { organizationId } of organizations) {
      createdCount += await database.transaction(async (transaction) => {
        const now = new Date();
        const recipientUserId = sql<string>`coalesce(${tasks.assignedToUserId}, ${tasks.createdByUserId})`;
        const taskLineMembership = exists(transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
          .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
          .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, leads.businessLineId), eq(businessLineMembers.memberId, authMember.id), eq(businessLines.status, 'active'))));
        const eligibleRecipient = or(sql`${authMember.role} ~ '(^|,)(owner|admin|manager)(,|$)'`, taskLineMembership);
        const overdueTasks = await transaction.select({ id: tasks.id, organizationId: tasks.organizationId, recipientUserId, dueAt: tasks.dueAt })
          .from(tasks)
          .innerJoin(authMember, and(eq(authMember.organizationId, tasks.organizationId), eq(authMember.userId, recipientUserId)))
          .innerJoin(leads, and(eq(leads.id, tasks.leadId), eq(leads.organizationId, tasks.organizationId)))
          .where(and(eq(tasks.organizationId, organizationId), eq(tasks.status, 'open'), lte(tasks.dueAt, now), eligibleRecipient))
          .orderBy(asc(tasks.dueAt), asc(tasks.id)).limit(limit).for('update', { of: tasks, skipLocked: true });
        if (!overdueTasks.length) return 0;
        const created = await transaction.insert(userNotifications).values(overdueTasks.map((task) => ({
            organizationId: task.organizationId,
            recipientUserId: task.recipientUserId,
            taskId: task.id,
            notificationType: 'task_overdue',
            idempotencyKey: `task-overdue:${task.id}:${task.recipientUserId}:${task.dueAt.toISOString()}`,
          }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id });
        return created.length;
      });
    }
    return createdCount;
  }

  async processTaskReminderNotifications(limit = 100): Promise<number> {
    const organizations = await database.selectDistinct({ organizationId: authMember.organizationId }).from(authMember);
    let createdCount = 0;
    const reminders = [
      { offsetMinutes: 60, notificationType: USER_NOTIFICATION_TYPE.taskReminderOneHour, key: '1h' },
      { offsetMinutes: 30, notificationType: USER_NOTIFICATION_TYPE.taskReminderThirtyMinutes, key: '30m' },
      { offsetMinutes: 1, notificationType: USER_NOTIFICATION_TYPE.taskReminderOneMinute, key: '1m' },
    ] as const;
    for (const { organizationId } of organizations) {
      createdCount += await database.transaction(async (transaction) => {
        let organizationCreatedCount = 0;
        const recipientUserId = sql<string>`coalesce(${tasks.assignedToUserId}, ${tasks.createdByUserId})`;
        const taskLineMembership = exists(transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
          .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
          .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, leads.businessLineId), eq(businessLineMembers.memberId, authMember.id), eq(businessLines.status, 'active'))));
        const eligibleRecipient = or(sql`${authMember.role} ~ '(^|,)(owner|admin|manager)(,|$)'`, taskLineMembership);
        for (const reminder of reminders) {
          const reminderTime = sql`now() + (${reminder.offsetMinutes} * interval '1 minute')`;
          const grace = reminder.offsetMinutes === 1 ? sql`now()` : sql`${reminderTime} - interval '5 minutes'`;
          const dueTasks = await transaction.select({ id: tasks.id, organizationId: tasks.organizationId, recipientUserId, dueAt: tasks.dueAt })
            .from(tasks)
            .innerJoin(authMember, and(eq(authMember.organizationId, tasks.organizationId), eq(authMember.userId, recipientUserId)))
            .innerJoin(leads, and(eq(leads.id, tasks.leadId), eq(leads.organizationId, tasks.organizationId)))
            .where(and(eq(tasks.organizationId, organizationId), eq(tasks.status, 'open'), gt(tasks.dueAt, grace), lte(tasks.dueAt, reminderTime), eligibleRecipient))
            .orderBy(asc(tasks.dueAt), asc(tasks.id)).limit(limit).for('update', { of: tasks, skipLocked: true });
          if (!dueTasks.length) continue;
          const created = await transaction.insert(userNotifications).values(dueTasks.map((task) => ({
            organizationId: task.organizationId,
            recipientUserId: task.recipientUserId,
            taskId: task.id,
            notificationType: reminder.notificationType,
            idempotencyKey: `task-reminder-${reminder.key}:${task.id}:${task.recipientUserId}:${task.dueAt.toISOString()}`,
          }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id });
          organizationCreatedCount += created.length;
        }
        return organizationCreatedCount;
      });
    }
    return createdCount;
  }

  async processRiskAlertNotifications(limit = 200): Promise<number> {
    const organizations = await database.selectDistinct({ organizationId: authMember.organizationId }).from(authMember);
    let createdCount = 0;
    const now = new Date();
    const daysToMonday = now.getUTCDay() === 0 ? 6 : now.getUTCDay() - 1;
    const weekStartDate = new Date(now);
    weekStartDate.setUTCDate(now.getUTCDate() - daysToMonday);
    const weekStartValue = weekStartDate.toISOString().slice(0, 10);
    for (const { organizationId } of organizations) {
      const managers = await database.select({ userId: authMember.userId }).from(authMember).where(and(
        eq(authMember.organizationId, organizationId),
        sql`${authMember.role} ~ '(^|,)(owner|admin|manager)(,|$)'`,
      ));
      const managerIds = managers.map(({ userId }) => userId);

      // opportunity_stage_stale_21d: open opportunity stuck in same stage for 21+ days
      const staleStageOpportunities = await database.select({
        id: opportunities.id,
        ownerUserId: opportunities.ownerUserId,
        stageChangedAt: opportunities.stageChangedAt,
      }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .where(and(
          eq(opportunities.organizationId, organizationId),
          sql`${opportunities.stage} not in ('won', 'lost')`,
          lte(opportunities.stageChangedAt, sql`now() - interval '21 days'`),
          notExists(database.select({ id: userNotifications.id }).from(userNotifications).where(and(
            eq(userNotifications.organizationId, organizationId),
            eq(userNotifications.opportunityId, opportunities.id),
            eq(userNotifications.notificationType, USER_NOTIFICATION_TYPE.opportunityStageStale21d),
            sql`${userNotifications.idempotencyKey} = 'opp-stage-stale-21d:' || ${opportunities.id} || ':' || ${opportunities.stageChangedAt}::date::text`,
          ))),
        )).limit(limit);

      if (staleStageOpportunities.length) {
        const ownerIds = [...new Set(staleStageOpportunities.flatMap(({ ownerUserId }) => ownerUserId ? [ownerUserId] : []))];
        const ownerMemberships = ownerIds.length
          ? new Set((await database.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, organizationId), inArray(authMember.userId, ownerIds)))).map(({ userId }) => userId))
          : new Set<string>();
        const staleValues = staleStageOpportunities.flatMap((opp) =>
          [...new Set([...managerIds, ...(opp.ownerUserId && ownerMemberships.has(opp.ownerUserId) ? [opp.ownerUserId] : [])])].map((recipientUserId) => ({
            organizationId,
            recipientUserId,
            opportunityId: opp.id,
            notificationType: USER_NOTIFICATION_TYPE.opportunityStageStale21d,
            idempotencyKey: `opp-stage-stale-21d:${opp.id}:${new Date(opp.stageChangedAt).toISOString().slice(0, 10)}`,
          })));
        if (staleValues.length) createdCount += (await database.insert(userNotifications).values(staleValues)
          .onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id })).length;
      }

      // opportunity_no_activity_14d: open opportunity without any logged activity in 14+ days
      const noActivityOpportunities = await database.select({
        id: opportunities.id,
        ownerUserId: opportunities.ownerUserId,
      }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .where(and(
          eq(opportunities.organizationId, organizationId),
          sql`${opportunities.stage} not in ('won', 'lost')`,
          notExists(database.select({ id: activities.id }).from(activities).where(and(
            eq(activities.organizationId, organizationId),
            eq(activities.opportunityId, opportunities.id),
            gt(activities.occurredAt, sql`now() - interval '14 days'`),
          ))),
          notExists(database.select({ id: userNotifications.id }).from(userNotifications).where(and(
            eq(userNotifications.organizationId, organizationId),
            eq(userNotifications.opportunityId, opportunities.id),
            eq(userNotifications.notificationType, USER_NOTIFICATION_TYPE.opportunityNoActivity14d),
            sql`${userNotifications.idempotencyKey} = 'opp-no-activity-14d:' || ${opportunities.id} || ':' || ${weekStartValue}`,
          ))),
        )).limit(limit);

      if (noActivityOpportunities.length) {
        const ownerIds = [...new Set(noActivityOpportunities.flatMap(({ ownerUserId }) => ownerUserId ? [ownerUserId] : []))];
        const ownerMemberships = ownerIds.length
          ? new Set((await database.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, organizationId), inArray(authMember.userId, ownerIds)))).map(({ userId }) => userId))
          : new Set<string>();
        const noActivityValues = noActivityOpportunities.flatMap((opp) =>
          [...new Set([...managerIds, ...(opp.ownerUserId && ownerMemberships.has(opp.ownerUserId) ? [opp.ownerUserId] : [])])].map((recipientUserId) => ({
            organizationId,
            recipientUserId,
            opportunityId: opp.id,
            notificationType: USER_NOTIFICATION_TYPE.opportunityNoActivity14d,
            idempotencyKey: `opp-no-activity-14d:${opp.id}:${weekStartValue}`,
          })));
        if (noActivityValues.length) createdCount += (await database.insert(userNotifications).values(noActivityValues)
          .onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id })).length;
      }

      // lead_no_response_10d: prospecting conversation where last outbound (by human) was sent 10+ days ago with no inbound reply
      const noResponseConversations = await database.select({
        id: conversations.id,
        ownerUserId: conversations.ownerUserId,
      }).from(conversations)
        .where(and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.origin, 'prospecting'),
          inArray(conversations.status, ['open', 'pending']),
          sql`exists (
            select 1 from messages outbound
            where outbound.organization_id = ${organizationId}
              and outbound.conversation_id = ${conversations.id}
              and outbound.direction = 'outbound'
              and outbound.actor_type = 'user'
              and outbound.occurred_at <= now() - interval '10 days'
              and not exists (
                select 1 from messages inbound
                where inbound.organization_id = outbound.organization_id
                  and inbound.conversation_id = outbound.conversation_id
                  and inbound.direction = 'inbound'
                  and inbound.occurred_at > outbound.occurred_at
              )
            order by outbound.occurred_at desc
            limit 1
          )`,
          notExists(database.select({ id: userNotifications.id }).from(userNotifications).where(and(
            eq(userNotifications.organizationId, organizationId),
            eq(userNotifications.conversationId, conversations.id),
            eq(userNotifications.notificationType, USER_NOTIFICATION_TYPE.leadNoResponse10d),
            sql`${userNotifications.idempotencyKey} = 'lead-no-response-10d:' || ${conversations.id} || ':' || ${weekStartValue}`,
          ))),
        )).limit(limit);

      if (noResponseConversations.length) {
        const ownerIds = [...new Set(noResponseConversations.flatMap(({ ownerUserId }) => ownerUserId ? [ownerUserId] : []))];
        const ownerMemberships = ownerIds.length
          ? new Set((await database.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, organizationId), inArray(authMember.userId, ownerIds)))).map(({ userId }) => userId))
          : new Set<string>();
        const noResponseValues = noResponseConversations.flatMap((conv) =>
          [...new Set([...managerIds, ...(conv.ownerUserId && ownerMemberships.has(conv.ownerUserId) ? [conv.ownerUserId] : [])])].map((recipientUserId) => ({
            organizationId,
            recipientUserId,
            conversationId: conv.id,
            notificationType: USER_NOTIFICATION_TYPE.leadNoResponse10d,
            idempotencyKey: `lead-no-response-10d:${conv.id}:${weekStartValue}`,
          })));
        if (noResponseValues.length) createdCount += (await database.insert(userNotifications).values(noResponseValues)
          .onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] }).returning({ id: userNotifications.id })).length;
      }
    }
    return createdCount;
  }

  async markRead(input: MarkUserNotificationReadDto): Promise<boolean> {
    const [updated] = await database.update(userNotifications).set({ readAt: new Date() }).where(and(
      eq(userNotifications.id, input.id),
      eq(userNotifications.organizationId, input.organizationId),
      eq(userNotifications.recipientUserId, input.userId),
      isNull(userNotifications.readAt),
    )).returning({ id: userNotifications.id });
    if (updated) return true;
    const [existing] = await database.select({ id: userNotifications.id }).from(userNotifications).where(and(
      eq(userNotifications.id, input.id), eq(userNotifications.organizationId, input.organizationId), eq(userNotifications.recipientUserId, input.userId),
    )).limit(1);
    return Boolean(existing);
  }

  async markAllRead(input: MarkAllUserNotificationsReadDto): Promise<void> {
    await database.update(userNotifications).set({ readAt: new Date() }).where(and(
      eq(userNotifications.organizationId, input.organizationId),
      eq(userNotifications.recipientUserId, input.userId),
      isNull(userNotifications.readAt),
    ));
  }
}
