import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, exists, ilike, inArray, isNull, notExists, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { env } from '../config/env';
import { businessLineMembers, businessLines, conversationGroupParticipants, conversationReads, conversationTagLinks, conversationTags, conversations, inboxReplyAssessments, leadContacts, leads, messageAttachments, messageHiddenForUsers, messages, messagingChannels, people, accounts } from '../db/schema';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { channelOperationModeSchema, channelProviderSchema, ChannelRecordDto, channelAssistantScheduleModeSchema, ChannelScheduleExceptionDto } from '../channels/channels.dto';
import { channelBusinessHours, channelAssistantScheduleExceptions } from '../db/schema';
import { AssistantQualificationDto, ConversationAssigneeDto, ConversationLeadSummaryDto, ConversationListItemDto, ConversationPageDto, ConversationRepositoryListDto, ConversationTagDto, conversationAutomationModeSchema } from './inbox.dto';
import { INBOX_MESSAGE_SEARCH_CONFIGURATION } from './inbox.constants';
import { INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY, INBOX_REPLY_ASSESSMENT_PENDING_GRACE_SECONDS } from './inbox-reply-assessment.constants';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { conversationAssigneeRoleValues } from './inbox.repository.helpers';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';

@Injectable()
export class InboxConversationListRepository {
  constructor(private readonly accessRepo: InboxConversationAccessRepository) {}

  async list(input: ConversationRepositoryListDto): Promise<ConversationPageDto> {
    const conditions = [eq(conversations.organizationId, input.organizationId)];
    const accessibleBusinessLineIds = input.canManageAll ? null : await this.accessibleBusinessLineIds(input.organizationId, input.userId);
    const firstUnreadMessageId = sql<string | null>`(
      select unread_message.id
      from messages unread_message
      left join conversation_reads conversation_read
        on conversation_read.organization_id = unread_message.organization_id
        and conversation_read.conversation_id = unread_message.conversation_id
        and conversation_read.user_id = ${input.userId}
      left join messages read_cursor_message
        on read_cursor_message.id = conversation_read.last_read_message_id
        and read_cursor_message.organization_id = conversation_read.organization_id
        and read_cursor_message.conversation_id = conversation_read.conversation_id
        and read_cursor_message.direction = 'inbound'
      where unread_message.organization_id = ${input.organizationId}
        and unread_message.conversation_id = ${conversations.id}
        and unread_message.direction = 'inbound'
        and (
          (
            conversation_read.last_read_message_id is not null
            and (
              unread_message.occurred_at > coalesce(read_cursor_message.occurred_at, conversation_read.last_read_at)
              or (
                unread_message.occurred_at = coalesce(read_cursor_message.occurred_at, conversation_read.last_read_at)
                and unread_message.id > conversation_read.last_read_message_id
              )
            )
          )
          or (
            conversation_read.last_read_message_id is null
            and unread_message.created_at > coalesce(conversation_read.last_read_at, 'epoch'::timestamptz)
          )
        )
      order by
        case when conversation_read.last_read_message_id is null then unread_message.created_at else unread_message.occurred_at end asc,
        unread_message.id asc
      limit 1
    )`;
    const unreadExists = sql<boolean>`${firstUnreadMessageId} is not null`;
    const latestAwaitingInbound = database.select({
      occurredAt: messages.occurredAt,
      assessmentOutcome: inboxReplyAssessments.outcome,
      assessmentModelKey: inboxReplyAssessments.modelKey,
      assessmentUpdatedAt: inboxReplyAssessments.updatedAt,
    }).from(messages)
      .leftJoin(inboxReplyAssessments, and(
        eq(inboxReplyAssessments.organizationId, messages.organizationId),
        eq(inboxReplyAssessments.conversationId, messages.conversationId),
        eq(inboxReplyAssessments.inboundMessageId, messages.id),
      ))
      .where(and(
        eq(messages.organizationId, input.organizationId),
        eq(messages.conversationId, conversations.id),
        eq(messages.direction, 'inbound'),
        eq(conversations.conversationType, 'direct'),
        eq(conversations.automationMode, 'human'),
        inArray(conversations.status, ['open', 'pending']),
        sql`not exists (
          select 1 from messages outbound
          where outbound.organization_id = ${messages.organizationId}
            and outbound.conversation_id = ${messages.conversationId}
            and outbound.direction = 'outbound'
            and outbound.actor_type = 'user'
            and (outbound.delivery_state in ('accepted', 'delivered', 'read') or outbound.provider_metadata->'evolution'->>'source' = 'provider_echo')
            and (outbound.occurred_at > ${messages.occurredAt} or (outbound.occurred_at = ${messages.occurredAt} and outbound.id > ${messages.id}))
        )`,
      ))
      .orderBy(desc(messages.occurredAt), desc(messages.id))
      .limit(1)
      .as('latest_awaiting_inbound');
    const replyAssessmentPending = sql<boolean>`coalesce(${Boolean(env.ANTHROPIC_API_KEY)} and ${latestAwaitingInbound.assessmentOutcome} = 'pending' and ${latestAwaitingInbound.assessmentUpdatedAt} > now() - (${INBOX_REPLY_ASSESSMENT_PENDING_GRACE_SECONDS} * interval '1 second'), false)`;
    const replyAssessmentDelayed = sql<boolean>`coalesce(${Boolean(env.ANTHROPIC_API_KEY)} and ${latestAwaitingInbound.assessmentOutcome} = 'pending' and ${latestAwaitingInbound.assessmentUpdatedAt} <= now() - (${INBOX_REPLY_ASSESSMENT_PENDING_GRACE_SECONDS} * interval '1 second'), false)`;
    const replyAssessmentUncertain = sql<boolean>`coalesce(${Boolean(env.ANTHROPIC_API_KEY)} and ${latestAwaitingInbound.assessmentOutcome} = 'uncertain', false)`;
    const replyAssessmentCanRestore = sql<boolean>`coalesce(${Boolean(env.ANTHROPIC_API_KEY)} and ${latestAwaitingInbound.assessmentOutcome} = 'resolved' and ${latestAwaitingInbound.assessmentModelKey} is not null and ${latestAwaitingInbound.assessmentModelKey} <> ${INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY}, false)`;
    const awaitingHumanReplySince = sql<Date | null>`case when ${latestAwaitingInbound.assessmentOutcome} = 'resolved' then null else ${latestAwaitingInbound.occurredAt} end`.mapWith((value) => value == null ? null : value instanceof Date ? value : new Date(String(value)));
    if (input.query.businessLineId) conditions.push(eq(messagingChannels.businessLineId, input.query.businessLineId));
    if (accessibleBusinessLineIds) conditions.push(inArray(messagingChannels.businessLineId, accessibleBusinessLineIds));
    if (input.query.status) conditions.push(eq(conversations.status, input.query.status));
    if (input.query.conversationId) conditions.push(eq(conversations.id, input.query.conversationId));
    if (input.query.channelId) conditions.push(eq(conversations.channelId, input.query.channelId));
    if (input.canManageAll && input.query.ownerUserId === 'unassigned') conditions.push(sql`${conversations.ownerUserId} is null`);
    else if (input.canManageAll && input.query.ownerUserId) conditions.push(eq(conversations.ownerUserId, input.query.ownerUserId));
    if (input.query.mineOnly) conditions.push(eq(conversations.ownerUserId, input.userId));
    if (input.query.search) {
      const pattern = `%${input.query.search.replace(/[\\%_]/g, '\\$&')}%`;
      const matchingGroupParticipant = exists(database.select({ id: conversationGroupParticipants.conversationId }).from(conversationGroupParticipants)
        .where(and(eq(conversationGroupParticipants.organizationId, input.organizationId), eq(conversationGroupParticipants.conversationId, conversations.id), eq(conversationGroupParticipants.isPresent, true), or(ilike(conversationGroupParticipants.displayName, pattern), ilike(conversationGroupParticipants.phone, pattern)))));
      const messageSearchQuery = sql`plainto_tsquery(${sql.raw(`'${INBOX_MESSAGE_SEARCH_CONFIGURATION}'`)}, ${input.query.search})`;
      const matchingMessage = exists(database.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, conversations.id), eq(messages.isDeleted, false), notExists(database.select({ id: messageHiddenForUsers.messageId }).from(messageHiddenForUsers)
          .where(and(eq(messageHiddenForUsers.messageId, messages.id), eq(messageHiddenForUsers.organizationId, input.organizationId), eq(messageHiddenForUsers.userId, input.userId)))), or(sql`to_tsvector(${sql.raw(`'${INBOX_MESSAGE_SEARCH_CONFIGURATION}'`)}, coalesce(${messages.bodyText}, '')) @@ ${messageSearchQuery}`, sql`to_tsvector(${sql.raw(`'${INBOX_MESSAGE_SEARCH_CONFIGURATION}'`)}, coalesce(${messages.transcriptText}, '')) @@ ${messageSearchQuery}`))));
      conditions.push(or(ilike(accounts.name, pattern), ilike(people.name, pattern), ilike(people.phone, pattern), ilike(conversations.displayName, pattern), matchingGroupParticipant, matchingMessage)!);
    }
    if (input.query.unreadOnly) conditions.push(unreadExists);
    if (input.query.awaitingHumanReplyOnly) conditions.push(sql`${awaitingHumanReplySince} is not null`);
    if (input.query.archivedOnly) conditions.push(eq(conversations.providerArchived, true));
    else if (!input.query.conversationId) conditions.push(sql`coalesce(${conversations.providerArchived}, false) = false`);
    if (input.query.tagId) conditions.push(sql`exists (select 1 from conversation_tag_links ctl where ctl.organization_id = ${input.organizationId} and ctl.conversation_id = ${conversations.id} and ctl.tag_id = ${input.query.tagId})`);
    const countQuery = database.select({ total: count() }).from(conversations)
      .leftJoin(accounts, and(eq(accounts.id, conversations.accountId), eq(accounts.organizationId, conversations.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .leftJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)));
    const messageActivityAt = sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`;
    const pinnedFirst = asc(sql`case when coalesce(${conversations.providerPinned}, false) then 0 else 1 end`);
    const conversationOrder = input.query.sort === 'newest'
      ? [pinnedFirst, desc(messageActivityAt), desc(conversations.id)] as const
      : input.query.sort === 'oldest'
        ? [pinnedFirst, asc(messageActivityAt), asc(conversations.id)] as const
        : input.query.awaitingHumanReplyOnly
          ? [asc(awaitingHumanReplySince), desc(conversations.id)] as const
          : [pinnedFirst, asc(sql`case when ${awaitingHumanReplySince} is not null then 0 else 1 end`), asc(awaitingHumanReplySince), desc(messageActivityAt), desc(conversations.id)] as const;
    const [countRows, rows] = await Promise.all([
      input.query.awaitingHumanReplyOnly
        ? countQuery.leftJoinLateral(latestAwaitingInbound, sql`true`).where(and(...conditions))
        : countQuery.where(and(...conditions)),
      database.select({ id: conversations.id, accountId: conversations.accountId, personId: conversations.personId, provider: conversations.provider, conversationType: conversations.conversationType, displayName: conversations.displayName, status: conversations.status, providerArchived: conversations.providerArchived, providerPinned: conversations.providerPinned, providerUnreadCount: conversations.providerUnreadCount, providerDeleted: conversations.providerDeleted, whatsappBlocked: conversations.whatsappBlocked, isMuted: conversations.isMuted, accountName: accounts.name, personName: people.name, personEmail: people.email, personPhone: sql<string | null>`coalesce(nullif(trim(${people.phone}), ''), case when ${conversations.conversationType} = 'direct' then nullif(concat('+', nullif(regexp_replace(coalesce(${conversations.providerRecipientId}, ''), '[^0-9]', '', 'g'), '')), '+') end)`, lastMessageAt: conversations.lastMessageAt, createdAt: conversations.createdAt, channelId: conversations.channelId, channelName: messagingChannels.displayName, channelPhoneNumber: messagingChannels.phoneNumber, channelProvider: messagingChannels.provider, businessLineId: messagingChannels.businessLineId, businessLineName: businessLines.name, businessLineStatus: businessLines.status, channelActive: messagingChannels.isActive, channelConfigured: messagingChannels.credentialsCiphertext, ownerUserId: conversations.ownerUserId, ownerName: authUser.name, automationMode: conversations.automationMode, qualificationIntent: conversations.assistantQualificationIntent, qualificationSummary: conversations.assistantQualificationSummary, confirmedFacts: conversations.assistantConfirmedFacts, unknowns: conversations.assistantUnknowns, nextStep: conversations.assistantNextStep, qualificationUpdatedAt: conversations.assistantQualificationUpdatedAt, unread: unreadExists, firstUnreadMessageId, awaitingHumanReplySince, replyAssessmentPending, replyAssessmentDelayed, replyAssessmentUncertain, replyAssessmentCanRestore })
        .from(conversations)
        .leftJoin(accounts, and(eq(accounts.id, conversations.accountId), eq(accounts.organizationId, conversations.organizationId)))
        .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
        .leftJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .leftJoin(authMember, and(eq(authMember.organizationId, conversations.organizationId), eq(authMember.userId, conversations.ownerUserId)))
        .leftJoin(authUser, eq(authUser.id, authMember.userId))
        .leftJoinLateral(latestAwaitingInbound, sql`true`)
        .where(and(...conditions))
        .orderBy(...conversationOrder)
        .limit(input.query.limit).offset(input.query.offset),
    ]);
    const total = countRows[0]?.total ?? 0;
    const conversationPersonIds = rows.flatMap((row) => row.personId ? [row.personId] : []);
    const [latestMessages, leadRows, tagRows] = await Promise.all([
      rows.length ? database.selectDistinctOn([messages.conversationId], { id: messages.id, conversationId: messages.conversationId, bodyText: sql<string | null>`left(${messages.bodyText}, 180)`, direction: messages.direction, deliveryState: messages.deliveryState, providerMetadata: messages.providerMetadata }).from(messages).where(and(eq(messages.organizationId, input.organizationId), inArray(messages.conversationId, rows.map((row) => row.id)))).orderBy(messages.conversationId, desc(messages.occurredAt), desc(messages.id)) : Promise.resolve([]),
      conversationPersonIds.length ? database.select({ accountId: leads.accountId, personId: sql<string>`coalesce(${leadContacts.personId}, ${leads.personId})`, status: leads.status, source: leads.source, nextActionAt: leads.nextActionAt, updatedAt: leads.updatedAt }).from(leads).leftJoin(leadContacts, and(eq(leadContacts.leadId, leads.id), eq(leadContacts.organizationId, leads.organizationId), inArray(leadContacts.personId, conversationPersonIds))).where(and(eq(leads.organizationId, input.organizationId), or(inArray(leadContacts.personId, conversationPersonIds), inArray(leads.personId, conversationPersonIds)))).orderBy(desc(leads.updatedAt), desc(leads.id)) : Promise.resolve([]),
      rows.length ? database.select({ conversationId: conversationTagLinks.conversationId, id: conversationTags.id, name: conversationTags.name, color: conversationTags.color, origin: conversationTagLinks.origin, providerSyncState: conversationTagLinks.providerSyncState }).from(conversationTagLinks).innerJoin(conversationTags, and(eq(conversationTags.id, conversationTagLinks.tagId), eq(conversationTags.organizationId, conversationTagLinks.organizationId))).where(and(eq(conversationTagLinks.organizationId, input.organizationId), inArray(conversationTagLinks.conversationId, rows.map((row) => row.id)))).orderBy(asc(conversationTags.name)) : Promise.resolve([]),
    ]);
    const latestMessageByConversation = new Map(latestMessages.map((message) => [message.conversationId, message]));
    const latestAttachmentRows = latestMessages.length ? await database.select({ messageId: messageAttachments.messageId, fileName: messageAttachments.fileName }).from(messageAttachments).where(and(eq(messageAttachments.organizationId, input.organizationId), inArray(messageAttachments.messageId, latestMessages.map((message) => message.id)))) : [];
    const latestAttachmentByMessage = new Map(latestAttachmentRows.map((attachment) => [attachment.messageId, attachment.fileName]));
    const leadByContact = new Map<string, typeof leadRows[number]>();
    for (const lead of leadRows) { const key = `${lead.accountId}:${lead.personId}`; if (!leadByContact.has(key)) leadByContact.set(key, lead); }
    const tagsByConversation = new Map<string, ConversationTagDto[]>();
    for (const tag of tagRows) {
      const conversationTagsForRow = tagsByConversation.get(tag.conversationId);
      if (conversationTagsForRow) conversationTagsForRow.push(new ConversationTagDto(tag.id, tag.name, tag.color, tag.origin as 'local' | 'whatsapp' | 'both', tag.providerSyncState as 'local' | 'provider_accepted' | 'provider_confirmed' | 'failed'));
      else tagsByConversation.set(tag.conversationId, [new ConversationTagDto(tag.id, tag.name, tag.color, tag.origin as 'local' | 'whatsapp' | 'both', tag.providerSyncState as 'local' | 'provider_accepted' | 'provider_confirmed' | 'failed')]);
    }
    const data = rows.map((row) => { const lead = row.personId ? leadByContact.get(`${row.accountId}:${row.personId}`) : undefined; const canReply = row.conversationType === 'group' ? row.provider === 'evolution' : Boolean(row.personPhone); const latestMessage = latestMessageByConversation.get(row.id); const encryptedReaction = Boolean(latestMessage?.providerMetadata?.evolution?.encryptedReaction); const latestPreview = latestMessage?.bodyText ?? (encryptedReaction ? null : latestMessage ? latestAttachmentByMessage.get(latestMessage.id) ?? latestMessage.providerMetadata?.evolution?.reaction?.emoji ?? null : null); const previewKind = encryptedReaction ? 'encrypted_reaction' : latestPreview ? 'text' : latestMessage ? 'non_text' : null; const groupAuthor = latestMessage?.providerMetadata?.evolution?.author; return new ConversationListItemDto(row.id, row.provider, row.status, row.accountName, row.personName, row.personEmail, row.personPhone, lead ? new ConversationLeadSummaryDto(lead.status, lead.source, lead.nextActionAt?.toISOString() ?? null) : null, row.lastMessageAt?.toISOString() ?? null, row.createdAt.toISOString(), row.channelId, row.channelName, row.channelPhoneNumber, row.channelProvider, row.ownerUserId, row.ownerName, conversationAutomationModeSchema.parse(row.automationMode), Boolean(canReply && row.channelActive && row.channelConfigured), row.unread, tagsByConversation.get(row.id) ?? [], row.qualificationIntent && row.qualificationSummary && row.qualificationUpdatedAt ? new AssistantQualificationDto(row.qualificationIntent, row.qualificationSummary, row.confirmedFacts, row.unknowns, row.nextStep ?? '', row.qualificationUpdatedAt.toISOString()) : null, row.businessLineId, row.businessLineName, row.providerArchived, row.providerPinned, row.providerUnreadCount, row.providerDeleted, row.conversationType === 'group' ? 'group' : 'direct', row.displayName, latestPreview, latestMessage?.direction ?? null, latestMessage?.deliveryState ?? null, row.firstUnreadMessageId, previewKind, groupAuthor?.name ?? null, groupAuthor?.phone ?? null, row.awaitingHumanReplySince?.toISOString() ?? null, row.replyAssessmentPending, row.replyAssessmentDelayed, row.replyAssessmentUncertain, row.replyAssessmentCanRestore, row.whatsappBlocked, row.isMuted); });
    return new ConversationPageDto(data, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + data.length < total });
  }

  async countUnread(organizationId: string, userId: string, canManageAll: boolean): Promise<number> {
    const accessibleBusinessLineIds = canManageAll ? null : await this.accessibleBusinessLineIds(organizationId, userId);
    if (accessibleBusinessLineIds?.length === 0) return 0;
    const [result] = await database.select({ total: count() }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(
        eq(conversations.organizationId, organizationId),
        accessibleBusinessLineIds ? inArray(messagingChannels.businessLineId, accessibleBusinessLineIds) : undefined,
        sql`exists (
          select 1 from messages unread_message
          left join conversation_reads conversation_read
            on conversation_read.organization_id = unread_message.organization_id
            and conversation_read.conversation_id = unread_message.conversation_id
            and conversation_read.user_id = ${userId}
          left join messages read_cursor_message
            on read_cursor_message.id = conversation_read.last_read_message_id
            and read_cursor_message.organization_id = conversation_read.organization_id
            and read_cursor_message.conversation_id = conversation_read.conversation_id
            and read_cursor_message.direction = 'inbound'
          where unread_message.organization_id = ${organizationId}
            and unread_message.conversation_id = ${conversations.id}
            and unread_message.direction = 'inbound'
            and (
              (conversation_read.last_read_message_id is not null and (
                unread_message.occurred_at > coalesce(read_cursor_message.occurred_at, conversation_read.last_read_at)
                or (unread_message.occurred_at = coalesce(read_cursor_message.occurred_at, conversation_read.last_read_at)
                  and unread_message.id > conversation_read.last_read_message_id)
              ))
              or (conversation_read.last_read_message_id is null
                and unread_message.created_at > coalesce(conversation_read.last_read_at, 'epoch'::timestamptz))
            )
        )`,
      ));
    return result?.total ?? 0;
  }

  async accessibleBusinessLineIds(organizationId: string, userId: string): Promise<string[]> {
    const rows = await database.select({ businessLineId: businessLineMembers.businessLineId }).from(businessLineMembers)
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(authMember.userId, userId), eq(businessLines.status, 'active')));
    return rows.map((row) => row.businessLineId);
  }

  async listChannels(organizationId: string, userId: string, canManageAll: boolean): Promise<ChannelRecordDto[]> {
    const accessibleBusinessLineIds = canManageAll ? null : await this.accessibleBusinessLineIds(organizationId, userId);
    const rows = await database.select({ channel: messagingChannels, businessLineName: businessLines.name }).from(messagingChannels)
      .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
      .where(and(eq(messagingChannels.organizationId, organizationId), eq(messagingChannels.isActive, true), accessibleBusinessLineIds ? inArray(messagingChannels.businessLineId, accessibleBusinessLineIds) : undefined))
      .orderBy(messagingChannels.displayName, messagingChannels.id);
    const channelIds = rows.map(({ channel }) => channel.id);
    if (!channelIds.length) return [];
    const [hours, exceptions] = await Promise.all([
      database.select().from(channelBusinessHours).where(and(eq(channelBusinessHours.organizationId, organizationId), inArray(channelBusinessHours.channelId, channelIds))),
      database.select().from(channelAssistantScheduleExceptions).where(and(eq(channelAssistantScheduleExceptions.organizationId, organizationId), inArray(channelAssistantScheduleExceptions.channelId, channelIds))).orderBy(asc(channelAssistantScheduleExceptions.localDate)),
    ]);
    const hoursByChannel = new Map<string, typeof hours>();
    const exceptionsByChannel = new Map<string, typeof exceptions>();
    for (const row of hours) hoursByChannel.set(row.channelId, [...(hoursByChannel.get(row.channelId) ?? []), row]);
    for (const row of exceptions) exceptionsByChannel.set(row.channelId, [...(exceptionsByChannel.get(row.channelId) ?? []), row]);
    return rows.map(({ channel, businessLineName }) => new ChannelRecordDto(
      channel.id, channelProviderSchema.parse(channel.provider), channel.displayName, channel.phoneNumber, channel.providerChannelId, channel.providerAccountId,
      channel.isActive, channel.dailyMessageLimit, channel.dailyLimitTimeZone, 0, channel.createdAt.toISOString(), channel.updatedAt.toISOString(),
      Boolean(channel.credentialsCiphertext && channel.credentialsIv && channel.credentialsAuthTag), null, null,
      channelOperationModeSchema.parse(channel.operationMode), channelAssistantScheduleModeSchema.parse(channel.assistantScheduleMode),
      (hoursByChannel.get(channel.id) ?? []).map(({ dayOfWeek, startTime, endTime }) => ({ dayOfWeek, startTime, endTime })),
      channel.businessLineId, businessLineName,
      (exceptionsByChannel.get(channel.id) ?? []).map((row) => new ChannelScheduleExceptionDto(row.id, String(row.localDate), row.assistantEnabled, row.startTime, row.endTime, row.endDayOffset)),
      channel.inboundAssistantProfileId, channel.outboundAssistantProfileId, channel.pairedAt !== null, channel.activityOwnerUserId,
      channel.dailyNewContactGoal, channel.dailyContinuationGoal, channel.dailyContactGoal, channel.monthlyContactGoal,
      channel.campaignReplyAssistantProfileId, channel.outboundReplyAssistantProfileId, 0,
      channel.responseSlaAttentionMinutes, channel.responseSlaOverdueMinutes,
    ));
  }

  async listAssignees(organizationId: string): Promise<ConversationAssigneeDto[]> {
    const rows = await database.select({ id: authUser.id, name: authUser.name, role: authMember.role }).from(authMember)
      .innerJoin(authUser, eq(authUser.id, authMember.userId)).where(and(eq(authMember.organizationId, organizationId), sql`string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${conversationAssigneeRoleValues}]::text[]`)).orderBy(asc(authUser.name));
    return rows.map((row) => new ConversationAssigneeDto(row.id, row.name, row.role));
  }

  async listFollowUpAssignees(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<ConversationAssigneeDto[] | null> {
    if (!await this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId, isPlatformOrganizationContext)) return null;
    const [conversation] = await database.select({ businessLineId: messagingChannels.businessLineId }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId), eq(businessLines.status, BUSINESS_LINE_STATUS.active))).limit(1);
    if (!conversation?.businessLineId) return null;
    const rows = await database.selectDistinct({ id: authUser.id, name: authUser.name, role: authMember.role }).from(authMember)
      .innerJoin(authUser, eq(authUser.id, authMember.userId))
      .leftJoin(businessLineMembers, and(eq(businessLineMembers.memberId, authMember.id), eq(businessLineMembers.organizationId, authMember.organizationId), eq(businessLineMembers.businessLineId, conversation.businessLineId)))
      .where(and(eq(authMember.organizationId, organizationId), sql`(string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${conversationAssigneeRoleValues}]::text[])`, sql`(${businessLineMembers.memberId} is not null or string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY['owner','admin','manager']::text[])`))
      .orderBy(asc(authUser.name));
    return rows.map((row) => new ConversationAssigneeDto(row.id, row.name, row.role));
  }
}
