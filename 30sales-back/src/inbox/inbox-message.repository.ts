import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, exists, ilike, inArray, lte, notExists, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { assistantRuns, auditEvents, businessLineMembers, businessLines, conversationReads, conversations, leadContacts, leads, leadStatusHistory, messageAttachments, messageHiddenForUsers, messages, messagingChannels, outboxEvents, people, userNotifications } from '../db/schema';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { MessageAttachmentDto } from '../attachments/attachments.dto';
import { ConversationMessageDeliveryDto, ConversationMessageSendDto, ConversationMessagesQueryDto, ConversationNoteCreateDto, ConversationReadDto, ConversationReadResultDto, MessageRecordDto } from './inbox.dto';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { OUTBOUND_MEDIA_ATTACHMENT_STATUS, OUTBOUND_MEDIA_ERROR } from './outbound-media.constants';
import { CHANNEL_CONNECTION_ERROR, CHANNEL_MESSAGE_QUOTA_ERROR, CHANNEL_PROVIDER, CHANNEL_QUOTA_COUNTED_DIRECTION, CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE, CHANNEL_SEND_BLOCKED_CONNECTION_STATUSES } from '../channels/channels.constants';
import { INBOX_MESSAGE_HIDDEN_AUDIT_ACTION } from './inbox.constants';
import { channelProviderSchema } from '../channels/channels.dto';
import { applyPendingEvolutionMessageStatuses } from '../webhooks/pending-message-statuses';
import { LEAD_STATUS } from '../leads/constants';
import { isBrazilianLandline, normalizeBrazilianPhone } from './phone-utils';
import { OUTBOUND_AUDIO_TRANSCRIPTION_EVENT, outboundAudioTranscriptionIdempotencyKey } from '../agents/outbound-audio-transcription.constants';
import { USER_NOTIFICATION_TYPE } from '../notifications/notifications.constants';
import { InboxConversationRepository } from './inbox-conversation.repository';
import type { QuotedMessage } from './channel-messaging-adapter';

type PreparedMessageSend = { kind: 'prepared'; message: MessageRecordDto; channelId: string; recipientPhone: string; provider: 'evolution' | 'whatsapp_cloud_api'; providerChannelId: string; targetMessage: { externalMessageId: string; remoteJid: string | null; fromMe: boolean; participant: string | null; bodyText: string | null } | null; credentials: { ciphertext: string; iv: string; authTag: string }; firstOutreachLeadId: string | null };
type MessageSendResult = PreparedMessageSend | { kind: 'duplicate'; message: MessageRecordDto } | 'not_found' | 'not_owner' | 'whatsapp_blocked' | 'automation_not_human' | 'channel_unavailable' | 'credentials_missing' | 'recipient_missing' | 'recipient_landline' | 'target_message_unavailable' | 'lead_outreach_reserved' | 'lead_outreach_permission_required' | typeof CHANNEL_MESSAGE_QUOTA_ERROR.dailyLimitReached | typeof CHANNEL_CONNECTION_ERROR.unavailable;
export type PreparedMessageMutation = { channelId: string; provider: 'evolution' | 'whatsapp_cloud_api'; providerChannelId: string; recipientPhone: string; credentials: { ciphertext: string; iv: string; authTag: string }; targetMessage: QuotedMessage };

@Injectable()
export class InboxMessageRepository {
  constructor(private readonly convRepo: InboxConversationRepository) {}

  async listMessages(input: ConversationMessagesQueryDto): Promise<MessageRecordDto[] | null> {
    const canReadConversation = input.isPlatformOrganizationContext
      ? Boolean((await database.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1))[0])
      : await this.convRepo.canAccessConversationLine(input.organizationId, input.conversationId, input.userId);
    if (!canReadConversation) return null;
    const hiddenForCurrentUser = sql<boolean>`${exists(database.select({ id: messageHiddenForUsers.messageId }).from(messageHiddenForUsers).where(and(eq(messageHiddenForUsers.messageId, messages.id), eq(messageHiddenForUsers.organizationId, input.organizationId), eq(messageHiddenForUsers.userId, input.userId))))}`;
    const rows = await database.select({ id: messages.id, externalMessageId: messages.externalMessageId, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, actorName: authUser.name, bodyText: messages.bodyText, providerMetadata: messages.providerMetadata, transcriptText: messages.transcriptText, isDeleted: messages.isDeleted, isHiddenForUser: hiddenForCurrentUser, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt })
      .from(messages).leftJoin(authUser, eq(authUser.id, messages.actorUserId)).where(and(eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), input.search ? notExists(database.select({ id: messageHiddenForUsers.messageId }).from(messageHiddenForUsers).where(and(eq(messageHiddenForUsers.messageId, messages.id), eq(messageHiddenForUsers.organizationId, input.organizationId), eq(messageHiddenForUsers.userId, input.userId)))) : undefined, input.search ? or(ilike(messages.bodyText, `%${input.search}%`), ilike(messages.transcriptText, `%${input.search}%`)) : undefined, input.search ? eq(messages.isDeleted, false) : undefined))
      .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(input.limit).offset(input.offset);
    const visibleMessageIds = rows.filter((row) => !row.isHiddenForUser && !row.isDeleted).map((row) => row.id);
    const attachmentRows = visibleMessageIds.length ? await database.select({ messageId: messageAttachments.messageId, id: messageAttachments.id, mediaType: messageAttachments.mediaType, mimeType: messageAttachments.mimeType, fileName: messageAttachments.fileName, sizeBytes: messageAttachments.sizeBytes, status: messageAttachments.status, attemptCount: messageAttachments.attemptCount, lastErrorCode: messageAttachments.lastErrorCode, lastErrorStage: messageAttachments.lastErrorStage })
      .from(messageAttachments).where(and(eq(messageAttachments.organizationId, input.organizationId), inArray(messageAttachments.messageId, visibleMessageIds))) : [];
    const messageIds = rows.filter((row) => !row.isDeleted && !row.isHiddenForUser && !row.transcriptText).map((row) => row.id);
    const outboundTranscriptionEvents = messageIds.length ? await database.select({ messageId: outboxEvents.aggregateId, status: outboxEvents.status, createdAt: outboxEvents.createdAt }).from(outboxEvents)
      .where(and(eq(outboxEvents.organizationId, input.organizationId), eq(outboxEvents.eventType, 'message.outbound_audio_transcription_requested'), inArray(outboxEvents.aggregateId, messageIds))).orderBy(asc(outboxEvents.createdAt)) : [];
    const inboundTranscriptionRuns = messageIds.length ? await database.select({ messageId: assistantRuns.inboundMessageId, status: assistantRuns.status, createdAt: assistantRuns.startedAt }).from(assistantRuns)
      .where(and(eq(assistantRuns.organizationId, input.organizationId), eq(assistantRuns.operation, 'audio_transcription'), inArray(assistantRuns.inboundMessageId, messageIds))).orderBy(asc(assistantRuns.startedAt)) : [];
    const transcriptionStatuses = new Map<string, 'processing' | 'failed'>();
    for (const event of outboundTranscriptionEvents) {
      if (event.status === 'pending') transcriptionStatuses.set(event.messageId, 'processing');
      if (event.status === 'failed') transcriptionStatuses.set(event.messageId, 'failed');
      if (event.status === 'published') transcriptionStatuses.delete(event.messageId);
    }
    for (const run of inboundTranscriptionRuns) {
      if (run.status === 'started') transcriptionStatuses.set(run.messageId, 'processing');
      if (run.status === 'failed') transcriptionStatuses.set(run.messageId, 'failed');
      if (run.status === 'completed') transcriptionStatuses.delete(run.messageId);
    }
    const attachmentsByMessage = new Map<string, MessageAttachmentDto[]>();
    for (const attachment of attachmentRows) {
      const messageAttachmentsForRow = attachmentsByMessage.get(attachment.messageId);
      if (messageAttachmentsForRow) messageAttachmentsForRow.push(new MessageAttachmentDto(attachment.id, attachment.mediaType, attachment.mimeType, attachment.fileName, attachment.sizeBytes, attachment.status, attachment.attemptCount, attachment.lastErrorCode, attachment.lastErrorStage));
      else attachmentsByMessage.set(attachment.messageId, [new MessageAttachmentDto(attachment.id, attachment.mediaType, attachment.mimeType, attachment.fileName, attachment.sizeBytes, attachment.status, attachment.attemptCount, attachment.lastErrorCode, attachment.lastErrorStage)]);
    }
    return rows.reverse().map((row) => new MessageRecordDto(row.id, row.direction, row.actorType, row.isHiddenForUser || row.isDeleted ? null : row.bodyText, row.deliveryState, row.occurredAt.toISOString(), row.actorUserId, row.actorName, attachmentsByMessage.get(row.id) ?? [], row.isHiddenForUser || row.isDeleted ? null : row.transcriptText, row.isDeleted, row.isHiddenForUser || row.isDeleted ? null : row.providerMetadata, row.isHiddenForUser || row.isDeleted ? null : row.externalMessageId, row.isHiddenForUser, row.isHiddenForUser || row.isDeleted || row.transcriptText ? null : transcriptionStatuses.get(row.id) ?? null));
  }

  async hideMessageForUser(input: { organizationId: string; conversationId: string; messageId: string; userId: string; correlationId: string | null; isPlatformOrganizationContext: boolean }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, input.isPlatformOrganizationContext)) return false;
      const [message] = await transaction.select({ id: messages.id }).from(messages).where(and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId))).limit(1);
      if (!message) return false;
      const [hidden] = await transaction.insert(messageHiddenForUsers).values({ organizationId: input.organizationId, messageId: input.messageId, userId: input.userId }).onConflictDoNothing().returning({ messageId: messageHiddenForUsers.messageId });
      if (hidden) await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: INBOX_MESSAGE_HIDDEN_AUDIT_ACTION, entityType: 'message', entityId: input.messageId, correlationId: input.correlationId, afterState: { conversationId: input.conversationId, scope: 'user' } });
      return true;
    });
  }

  async prepareProviderMessageMutation(input: { organizationId: string; conversationId: string; messageId: string; userId: string; isPlatformOrganizationContext: boolean }): Promise<PreparedMessageMutation | 'not_found' | 'not_owner' | 'automation_not_human' | 'channel_unavailable' | 'credentials_missing' | 'target_message_unavailable'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ channelId: conversations.channelId, personId: conversations.personId, recipientId: conversations.providerRecipientId, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode, conversationType: conversations.conversationType }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation || !await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.userId) return 'not_owner';
      if (conversation.automationMode !== 'human') return 'automation_not_human';
      if (!conversation.channelId) return 'channel_unavailable';
      const [message] = await transaction.select({ externalMessageId: messages.externalMessageId, direction: messages.direction, bodyText: messages.bodyText, isDeleted: messages.isDeleted, deliveryState: messages.deliveryState, providerMetadata: messages.providerMetadata }).from(messages)
        .where(and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId))).limit(1);
      if (!message || message.direction !== 'outbound' || message.isDeleted || message.deliveryState !== 'accepted' || !message.externalMessageId) return 'target_message_unavailable';
      const [channel] = await transaction.select({ provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, isActive: messagingChannels.isActive, lineStatus: businessLines.status, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag }).from(messagingChannels)
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(messagingChannels.id, conversation.channelId), eq(messagingChannels.organizationId, input.organizationId))).limit(1);
      const channelProvider = channelProviderSchema.safeParse(channel?.provider);
      if (!channel?.isActive || (channel.lineStatus && channel.lineStatus !== 'active') || !channelProvider.success) return 'channel_unavailable';
      if (!channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag) return 'credentials_missing';
      let recipientPhone = conversation.recipientId ?? '';
      if (conversation.conversationType === 'direct') {
        if (!conversation.personId) return 'channel_unavailable';
        const [person] = await transaction.select({ phone: people.phone }).from(people).where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).limit(1);
        recipientPhone = normalizeBrazilianPhone((person?.phone ?? '').replace(/\D/g, ''));
      }
      if (!recipientPhone) return 'channel_unavailable';
      const authorPhone = message.providerMetadata?.evolution?.author?.phone ?? null;
      const participant = authorPhone && !authorPhone.includes('@') ? `${authorPhone}@s.whatsapp.net` : authorPhone;
      return { channelId: conversation.channelId, provider: channelProvider.data, providerChannelId: channel.providerChannelId, recipientPhone, credentials: { ciphertext: channel.credentialsCiphertext, iv: channel.credentialsIv, authTag: channel.credentialsAuthTag }, targetMessage: { externalMessageId: message.externalMessageId, remoteJid: conversation.recipientId, fromMe: true, participant, bodyText: message.bodyText } };
    });
  }

  async commitProviderMessageEdit(input: { organizationId: string; conversationId: string; messageId: string; externalMessageId: string; userId: string; bodyText: string; correlationId: string | null; isPlatformOrganizationContext: boolean }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, input.isPlatformOrganizationContext)) return false;
      const occurredAt = new Date();
      const msgWhere = and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), eq(messages.direction, 'outbound'), eq(messages.externalMessageId, input.externalMessageId), eq(messages.isDeleted, false));
      const [existing] = await transaction.select({ id: messages.id, providerMetadata: messages.providerMetadata }).from(messages).where(msgWhere).for('update').limit(1);
      if (!existing) return false;
      const providerMetadata = { ...existing.providerMetadata, evolution: { ...existing.providerMetadata?.evolution, isEdited: true as const } };
      await transaction.update(messages).set({ bodyText: input.bodyText, providerMetadata }).where(eq(messages.id, existing.id));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.message_edited', entityType: 'message', entityId: input.messageId, correlationId: input.correlationId, afterState: { conversationId: input.conversationId, externalMessageId: input.externalMessageId } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: occurredAt.toISOString() })})`);
      return true;
    });
  }

  async commitProviderMessageDelete(input: { organizationId: string; conversationId: string; messageId: string; externalMessageId: string; userId: string; correlationId: string | null; isPlatformOrganizationContext: boolean }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, input.isPlatformOrganizationContext)) return false;
      const occurredAt = new Date();
      const [deleted] = await transaction.update(messages).set({ isDeleted: true, bodyText: null, transcriptText: null }).where(and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), eq(messages.direction, 'outbound'), eq(messages.externalMessageId, input.externalMessageId), eq(messages.isDeleted, false))).returning({ id: messages.id });
      if (!deleted) {
        const [alreadyDeleted] = await transaction.select({ id: messages.id }).from(messages).where(and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), eq(messages.direction, 'outbound'), eq(messages.externalMessageId, input.externalMessageId), eq(messages.isDeleted, true))).limit(1);
        return Boolean(alreadyDeleted);
      }
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.message_deleted_for_everyone', entityType: 'message', entityId: input.messageId, correlationId: input.correlationId, afterState: { conversationId: input.conversationId, externalMessageId: input.externalMessageId } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: occurredAt.toISOString() })})`);
      return true;
    });
  }

  async markRead(input: ConversationReadDto): Promise<ConversationReadResultDto | 'not_found' | 'invalid_message'> {
    return database.transaction(async (transaction) => {
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, input.isPlatformOrganizationContext)) return 'not_found';
      await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)))
        .for('update').limit(1);
      let lastInboundMessageId = input.lastInboundMessageId;
      if (!lastInboundMessageId) {
        const [latestInbound] = await transaction.select({ id: messages.id }).from(messages)
          .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.direction, 'inbound')))
          .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(1);
        lastInboundMessageId = latestInbound?.id ?? null;
        if (!lastInboundMessageId) {
          const [current] = await transaction.select({ lastReadAt: conversationReads.lastReadAt }).from(conversationReads)
            .where(and(eq(conversationReads.organizationId, input.organizationId), eq(conversationReads.conversationId, input.conversationId), eq(conversationReads.userId, input.userId))).limit(1);
          return new ConversationReadResultDto(input.conversationId, current?.lastReadAt?.toISOString() ?? null);
        }
      }
      const [message] = await transaction.select({ occurredAt: messages.occurredAt, externalMessageId: messages.externalMessageId }).from(messages)
        .where(and(eq(messages.id, lastInboundMessageId), eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.direction, 'inbound'))).limit(1);
      if (!message) return 'invalid_message';
      const [current] = await transaction.select({ id: conversationReads.id, lastReadAt: conversationReads.lastReadAt, lastReadMessageId: conversationReads.lastReadMessageId }).from(conversationReads)
        .where(and(eq(conversationReads.organizationId, input.organizationId), eq(conversationReads.conversationId, input.conversationId), eq(conversationReads.userId, input.userId))).for('update').limit(1);
      const lastReadAt = message.occurredAt;
      if (current?.lastReadMessageId) {
        const [currentMessage] = await transaction.select({ occurredAt: messages.occurredAt }).from(messages)
          .where(and(eq(messages.id, current.lastReadMessageId), eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId))).limit(1);
        if (currentMessage && (currentMessage.occurredAt > lastReadAt || (currentMessage.occurredAt.getTime() === lastReadAt.getTime() && current.lastReadMessageId >= lastInboundMessageId))) {
          return new ConversationReadResultDto(input.conversationId, currentMessage.occurredAt.toISOString());
        }
      } else if (current?.lastReadAt) {
        const [legacyCursorMessage] = await transaction.select({ id: messages.id, occurredAt: messages.occurredAt }).from(messages)
          .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.direction, 'inbound'), lte(messages.createdAt, current.lastReadAt))).orderBy(desc(messages.createdAt), desc(messages.id)).limit(1);
        if (legacyCursorMessage && (legacyCursorMessage.occurredAt > lastReadAt || (legacyCursorMessage.occurredAt.getTime() === lastReadAt.getTime() && legacyCursorMessage.id >= lastInboundMessageId))) {
          return new ConversationReadResultDto(input.conversationId, legacyCursorMessage.occurredAt.toISOString());
        }
      }
      if (current) {
        await transaction.update(conversationReads).set({ lastReadAt, lastReadMessageId: lastInboundMessageId, updatedAt: new Date() }).where(and(eq(conversationReads.id, current.id), eq(conversationReads.organizationId, input.organizationId)));
      } else {
        await transaction.insert(conversationReads).values({ organizationId: input.organizationId, conversationId: input.conversationId, userId: input.userId, lastReadAt, lastReadMessageId: lastInboundMessageId });
      }
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.marked_read', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, afterState: { lastReadAt: lastReadAt.toISOString(), lastInboundMessageId } });
      return new ConversationReadResultDto(input.conversationId, lastReadAt.toISOString(), true, message.externalMessageId);
    });
  }

  async getReadReceiptTarget(organizationId: string, conversationId: string, externalMessageId: string) {
    const [conv] = await database.select({
      channelId: conversations.channelId,
      externalConversationId: conversations.externalConversationId,
      providerChannelId: messagingChannels.providerChannelId,
      channelActive: messagingChannels.isActive,
      credentialsCiphertext: messagingChannels.credentialsCiphertext,
      credentialsIv: messagingChannels.credentialsIv,
      credentialsAuthTag: messagingChannels.credentialsAuthTag,
    }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
    if (!conv?.channelId || !conv.channelActive || !conv.credentialsCiphertext || !conv.credentialsIv || !conv.credentialsAuthTag) return null;
    return { channelId: conv.channelId, providerChannelId: conv.providerChannelId, externalConversationId: conv.externalConversationId, externalMessageId, credentials: { ciphertext: conv.credentialsCiphertext, iv: conv.credentialsIv, authTag: conv.credentialsAuthTag } };
  }

  async addNote(input: ConversationNoteCreateDto): Promise<MessageRecordDto | 'not_found' | 'not_owner'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation) return 'not_found';
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      const [duplicate] = await transaction.select({ id: messages.id, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, actorName: authUser.name, bodyText: messages.bodyText, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt }).from(messages)
        .leftJoin(authUser, eq(authUser.id, messages.actorUserId))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate) return new MessageRecordDto(duplicate.id, duplicate.direction, duplicate.actorType, duplicate.bodyText, duplicate.deliveryState, duplicate.occurredAt.toISOString(), duplicate.actorUserId, duplicate.actorName);
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId) return 'not_owner';
      const [actor] = await transaction.select({ name: authUser.name }).from(authUser).where(eq(authUser.id, input.actorUserId)).limit(1);
      const occurredAt = new Date();
      const [message] = await transaction.insert(messages).values({ organizationId: input.organizationId, conversationId: input.conversationId, direction: 'internal', actorType: 'user', actorUserId: input.actorUserId, bodyText: input.bodyText, deliveryState: 'unknown', idempotencyKey: input.idempotencyKey, occurredAt }).returning({ id: messages.id, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, bodyText: messages.bodyText, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.internal_note_added', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, afterState: { messageId: message.id } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: occurredAt.toISOString() })})`);
      return new MessageRecordDto(message.id, message.direction, message.actorType, message.bodyText, message.deliveryState, message.occurredAt.toISOString(), message.actorUserId, actor?.name ?? null);
    });
  }

  async prepareMessageSend(input: ConversationMessageSendDto): Promise<MessageSendResult> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, accountId: conversations.accountId, personId: conversations.personId, channelId: conversations.channelId, conversationType: conversations.conversationType, providerRecipientId: conversations.providerRecipientId, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode, whatsappBlocked: conversations.whatsappBlocked }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation) return 'not_found';
      if (conversation.whatsappBlocked) return 'whatsapp_blocked';
      const membership = input.isPlatformOrganizationContext ? null : (await transaction.select({ role: authMember.role }).from(authMember)
        .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, input.actorUserId))).for('share').limit(1))[0] ?? null;
      if (!input.isPlatformOrganizationContext && !membership) return 'not_found';
      if (!input.isPlatformOrganizationContext && membership && !hasOrganizationRole(membership.role, ORGANIZATION_MANAGEMENT_ROLES)) {
        if (!conversation.channelId) return 'not_found';
        const [channelLine] = await transaction.select({ businessLineId: messagingChannels.businessLineId }).from(messagingChannels)
          .where(and(eq(messagingChannels.id, conversation.channelId), eq(messagingChannels.organizationId, input.organizationId))).limit(1);
        if (!channelLine?.businessLineId) return 'not_found';
        const [line] = await transaction.select({ id: businessLines.id, status: businessLines.status }).from(businessLines)
          .where(and(eq(businessLines.id, channelLine.businessLineId), eq(businessLines.organizationId, input.organizationId))).for('share').limit(1);
        if (!line || line.status !== 'active') return 'not_found';
        const [lineMembership] = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
          .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
          .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, line.id), eq(authMember.userId, input.actorUserId))).limit(1);
        if (!lineMembership) return 'not_found';
      }
      const [duplicate] = await transaction.select({ id: messages.id, externalMessageId: messages.externalMessageId, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, actorName: authUser.name, bodyText: messages.bodyText, providerMetadata: messages.providerMetadata, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt }).from(messages)
        .leftJoin(authUser, eq(authUser.id, messages.actorUserId))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), eq(messages.idempotencyKey, input.idempotencyKey))).limit(1);
      if (duplicate) {
        const [attachment] = await transaction.select({ id: messageAttachments.id, mediaType: messageAttachments.mediaType, mimeType: messageAttachments.mimeType, fileName: messageAttachments.fileName, sizeBytes: messageAttachments.sizeBytes, status: messageAttachments.status }).from(messageAttachments)
          .where(and(eq(messageAttachments.messageId, duplicate.id), eq(messageAttachments.organizationId, input.organizationId))).limit(1);
        const attachments = attachment ? [new MessageAttachmentDto(attachment.id, attachment.mediaType, attachment.mimeType, attachment.fileName, attachment.sizeBytes, attachment.status)] : [];
        return { kind: 'duplicate', message: new MessageRecordDto(duplicate.id, duplicate.direction, duplicate.actorType, duplicate.bodyText, duplicate.deliveryState, duplicate.occurredAt.toISOString(), duplicate.actorUserId, duplicate.actorName, attachments, null, false, duplicate.providerMetadata, duplicate.externalMessageId) };
      }
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId && !input.allowLeadQueueSend) return 'not_owner';
      if (conversation.automationMode !== 'human') return 'automation_not_human';
      if (!conversation.channelId || (conversation.conversationType === 'direct' && !conversation.personId)) return 'channel_unavailable';
      let targetMessage: PreparedMessageSend['targetMessage'] = null;
      let providerMetadata: import('../db/schema').MessageProviderMetadata | null = null;
      if (input.targetMessageId) {
        const [target] = await transaction.select({ externalMessageId: messages.externalMessageId, direction: messages.direction, bodyText: messages.bodyText, isDeleted: messages.isDeleted, providerMetadata: messages.providerMetadata }).from(messages)
          .where(and(eq(messages.id, input.targetMessageId), eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId))).limit(1);
        if (!target || !target.externalMessageId || target.isDeleted || (input.mode === 'reply' && !target.bodyText)) return 'target_message_unavailable';
        const authorPhone = target.providerMetadata?.evolution?.author?.phone ?? null;
        const participant = authorPhone && !authorPhone.includes('@') ? `${authorPhone}@s.whatsapp.net` : authorPhone;
        targetMessage = { externalMessageId: target.externalMessageId, remoteJid: conversation.providerRecipientId, fromMe: target.direction === 'outbound', participant, bodyText: target.bodyText };
        providerMetadata = input.mode === 'reaction'
          ? { evolution: { reaction: { targetExternalMessageId: target.externalMessageId, emoji: input.bodyText ?? '' } } }
          : { evolution: { quotedMessage: { externalMessageId: target.externalMessageId, bodyText: target.bodyText } } };
      }
      if (input.mode === 'reaction' && !targetMessage) return 'target_message_unavailable';
      const [channel] = await transaction.select({ provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, isActive: messagingChannels.isActive, lineStatus: businessLines.status, connectionStatus: messagingChannels.connectionStatus, dailyMessageLimit: messagingChannels.dailyMessageLimit, dailyLimitTimeZone: messagingChannels.dailyLimitTimeZone, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag }).from(messagingChannels)
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(messagingChannels.id, conversation.channelId), eq(messagingChannels.organizationId, input.organizationId))).for('update', { of: messagingChannels }).limit(1);
      if (!channel?.isActive || (channel.lineStatus && channel.lineStatus !== 'active')) return 'channel_unavailable';
      if (!channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag) return 'credentials_missing';
      const channelProvider = channelProviderSchema.safeParse(channel.provider);
      if (!channelProvider.success) return 'channel_unavailable';
      if (conversation.conversationType === 'group' && (channelProvider.data !== CHANNEL_PROVIDER.evolution || !conversation.providerRecipientId?.endsWith('@g.us'))) return 'channel_unavailable';
      let recipientPhone = normalizeBrazilianPhone(conversation.providerRecipientId ?? '');
      if (conversation.conversationType === 'direct' && conversation.personId) {
        const [person] = await transaction.select({ phone: people.phone }).from(people).where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).limit(1);
        recipientPhone = normalizeBrazilianPhone((person?.phone ?? '').replace(/\D/g, ''));
        if (isBrazilianLandline(recipientPhone)) return 'recipient_landline';
        if (recipientPhone.length < 8 || recipientPhone.length > 15 || recipientPhone[0] === '0') return 'recipient_missing';
      }
      if (channelProvider.data === CHANNEL_PROVIDER.evolution && CHANNEL_SEND_BLOCKED_CONNECTION_STATUSES.some((status) => status === channel.connectionStatus)) return CHANNEL_CONNECTION_ERROR.unavailable;
      const [quota] = await transaction.select({ used: count() }).from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(conversations.channelId, conversation.channelId), eq(messages.direction, CHANNEL_QUOTA_COUNTED_DIRECTION), sql`${messages.deliveryState} <> ${CHANNEL_QUOTA_EXCLUDED_DELIVERY_STATE}`, sql`(${messages.occurredAt} at time zone ${channel.dailyLimitTimeZone})::date = (now() at time zone ${channel.dailyLimitTimeZone})::date`));
      if ((quota?.used ?? 0) >= channel.dailyMessageLimit) return CHANNEL_MESSAGE_QUOTA_ERROR.dailyLimitReached;
      let firstOutreachLeadId: string | null = null;
      const hasPriorConversationMessage = await transaction.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, input.conversationId), inArray(messages.direction, ['inbound', 'outbound']))).limit(1);
      if (input.allowLeadQueueSend && (conversation.conversationType !== 'direct' || !conversation.accountId || !conversation.personId || !channel.businessLineId)) return 'lead_outreach_reserved';
      if (conversation.conversationType === 'direct' && conversation.accountId && conversation.personId && channel.businessLineId && (hasPriorConversationMessage.length === 0 || input.allowLeadQueueSend)) {
        const campaignReservation = await transaction.select({ id: leads.id }).from(leads)
          .innerJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.personId, conversation.personId)))
          .innerJoin(outboxEvents, and(eq(outboxEvents.organizationId, leads.organizationId), sql`${outboxEvents.payload}->>'leadId' = ${leads.id}::text`))
          .where(and(eq(leads.organizationId, input.organizationId), eq(leads.accountId, conversation.accountId), eq(leads.businessLineId, channel.businessLineId), eq(outboxEvents.eventType, 'campaign.initial_outreach_requested'), inArray(outboxEvents.status, ['pending', 'processing']))).limit(1);
        if (campaignReservation.length) return 'lead_outreach_reserved';
        const matchingLeads = await transaction.select({ id: leads.id, status: leads.status, outreachDecision: leadContacts.outreachDecision, leadContactId: leadContacts.id }).from(leads)
          .innerJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.personId, conversation.personId)))
          .where(and(eq(leads.organizationId, input.organizationId), eq(leads.accountId, conversation.accountId), eq(leads.businessLineId, channel.businessLineId ?? '')))
          .orderBy(desc(leadContacts.isPrimary), leads.createdAt, leads.id).for('update', { of: leads }).limit(2);
        if (matchingLeads.length > 1) return 'lead_outreach_permission_required';
        const lead = matchingLeads[0];
        if (input.allowLeadQueueSend && (!lead || lead.id !== input.leadId || lead.leadContactId !== input.leadContactId)) return 'lead_outreach_reserved';
        if (lead && lead.status !== LEAD_STATUS.new && lead.status !== LEAD_STATUS.ready && lead.status !== LEAD_STATUS.queued && lead.status !== LEAD_STATUS.contacting) return 'lead_outreach_reserved';
        if (lead?.status === LEAD_STATUS.queued || lead?.status === LEAD_STATUS.contacting) firstOutreachLeadId = lead.id;
        if (lead?.status === LEAD_STATUS.new || lead?.status === LEAD_STATUS.ready) {
          const [claimedLead] = await transaction.update(leads).set({ status: LEAD_STATUS.queued, updatedAt: new Date() })
            .where(and(eq(leads.id, lead.id), eq(leads.organizationId, input.organizationId), inArray(leads.status, [LEAD_STATUS.new, LEAD_STATUS.ready]))).returning({ id: leads.id });
          if (!claimedLead) return 'lead_outreach_reserved';
          await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: lead.id, fromStatus: lead.status, toStatus: LEAD_STATUS.queued, changedByUserId: input.actorUserId });
          firstOutreachLeadId = lead.id;
        }
      }
      const [message] = await transaction.insert(messages).values({ organizationId: input.organizationId, conversationId: input.conversationId, direction: 'outbound', actorType: 'user', actorUserId: input.actorUserId, bodyText: input.bodyText, providerMetadata, deliveryState: 'requested', idempotencyKey: input.idempotencyKey, occurredAt: new Date() }).returning({ id: messages.id, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, bodyText: messages.bodyText, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt });
      await transaction.update(conversations).set({
        lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${message.occurredAt}), ${message.occurredAt})`,
        updatedAt: message.occurredAt,
      }).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)));
      const attachments = input.attachment ? [input.attachment] : [];
      if (input.attachment) await transaction.insert(messageAttachments).values({ id: input.attachment.id, organizationId: input.organizationId, messageId: message.id, channelId: conversation.channelId, provider: channelProvider.data, mediaType: input.attachment.mediaType, mimeType: input.attachment.mimeType, fileName: input.attachment.fileName, sizeBytes: input.attachment.sizeBytes, sha256: input.attachment.sha256, status: OUTBOUND_MEDIA_ATTACHMENT_STATUS.pending });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.message_requested', entityType: 'conversation', entityId: conversation.id, correlationId: input.correlationId, afterState: { messageId: message.id, channelProvider: channel.provider, deliveryState: 'requested', source: input.allowLeadQueueSend ? 'lead_queue' : 'inbox', ownerOverride: input.allowLeadQueueSend && conversation.ownerUserId !== input.actorUserId, mediaType: input.attachment?.mediaType ?? null, fileName: input.attachment?.fileName ?? null, sizeBytes: input.attachment?.sizeBytes ?? null } });
      return {
        kind: 'prepared', message: new MessageRecordDto(message.id, message.direction, message.actorType, message.bodyText, message.deliveryState, message.occurredAt.toISOString(), message.actorUserId, null, attachments.map((attachment) => new MessageAttachmentDto(attachment.id, attachment.mediaType, attachment.mimeType, attachment.fileName, attachment.sizeBytes, OUTBOUND_MEDIA_ATTACHMENT_STATUS.pending)), null, false, providerMetadata), channelId: conversation.channelId, recipientPhone, targetMessage,
        provider: channelProvider.data, providerChannelId: channel.providerChannelId,
        credentials: { ciphertext: channel.credentialsCiphertext, iv: channel.credentialsIv, authTag: channel.credentialsAuthTag }, firstOutreachLeadId,
      };
    });
  }

  async prepareMessageRetry(input: { organizationId: string; conversationId: string; messageId: string; userId: string; isPlatformOrganizationContext: boolean }): Promise<
    { kind: 'prepared'; messageId: string; bodyText: string; channelId: string; recipientPhone: string; provider: 'evolution' | 'whatsapp_cloud_api'; providerChannelId: string; credentials: { ciphertext: string; iv: string; authTag: string } } |
    'not_found' | 'not_failed' | 'no_body' | typeof CHANNEL_CONNECTION_ERROR.unavailable | 'channel_unavailable' | 'credentials_missing' | 'recipient_missing' | 'recipient_landline'
  > {
    return database.transaction(async (transaction) => {
      const canAccess = input.isPlatformOrganizationContext
        ? Boolean((await transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1))[0])
        : await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.userId, false);
      if (!canAccess) return 'not_found';

      const [msg] = await transaction.select({ id: messages.id, bodyText: messages.bodyText, deliveryState: messages.deliveryState })
        .from(messages).where(and(eq(messages.id, input.messageId), eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), eq(messages.direction, 'outbound'))).for('update').limit(1);
      if (!msg) return 'not_found';
      if (msg.deliveryState !== 'failed') return 'not_failed';
      if (!msg.bodyText) return 'no_body';

      const [conversation] = await transaction.select({ channelId: conversations.channelId, providerRecipientId: conversations.providerRecipientId, personId: conversations.personId, conversationType: conversations.conversationType })
        .from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
      if (!conversation?.channelId) return 'channel_unavailable';

      const [channel] = await transaction.select({ provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, isActive: messagingChannels.isActive, connectionStatus: messagingChannels.connectionStatus, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
        .from(messagingChannels).where(and(eq(messagingChannels.id, conversation.channelId), eq(messagingChannels.organizationId, input.organizationId))).limit(1);
      if (!channel?.isActive) return 'channel_unavailable';
      if (!channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag) return 'credentials_missing';

      const channelProvider = channelProviderSchema.safeParse(channel.provider);
      if (!channelProvider.success) return 'channel_unavailable';
      if (CHANNEL_SEND_BLOCKED_CONNECTION_STATUSES.some((status) => status === channel.connectionStatus)) return CHANNEL_CONNECTION_ERROR.unavailable;

      let recipientPhone = normalizeBrazilianPhone(conversation.providerRecipientId ?? '');
      if (conversation.conversationType === 'direct' && conversation.personId) {
        const [person] = await transaction.select({ phone: people.phone }).from(people).where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).limit(1);
        recipientPhone = normalizeBrazilianPhone((person?.phone ?? '').replace(/\D/g, ''));
        if (isBrazilianLandline(recipientPhone)) return 'recipient_landline';
        if (recipientPhone.length < 8 || recipientPhone.length > 15 || recipientPhone[0] === '0') return 'recipient_missing';
      }

      await transaction.update(messages).set({ deliveryState: 'requested' }).where(and(eq(messages.id, msg.id), eq(messages.organizationId, input.organizationId)));

      return { kind: 'prepared', messageId: msg.id, bodyText: msg.bodyText, channelId: conversation.channelId, providerChannelId: channel.providerChannelId, recipientPhone, provider: channelProvider.data, credentials: { ciphertext: channel.credentialsCiphertext, iv: channel.credentialsIv, authTag: channel.credentialsAuthTag } };
    });
  }

  async updateMessageDelivery(input: ConversationMessageDeliveryDto): Promise<MessageRecordDto | null> {
    return database.transaction(async (transaction) => {
      const [row] = await transaction.update(messages).set({ deliveryState: input.deliveryState, externalMessageId: input.externalMessageId })
        .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId))).returning({ id: messages.id, conversationId: messages.conversationId, direction: messages.direction, actorType: messages.actorType, actorUserId: messages.actorUserId, bodyText: messages.bodyText, providerMetadata: messages.providerMetadata, externalMessageId: messages.externalMessageId, deliveryState: messages.deliveryState, occurredAt: messages.occurredAt });
      if (!row) return null;
      if (input.firstOutreachLeadId && input.deliveryState !== 'unknown') {
        const nextLeadStatus = input.deliveryState === 'accepted' ? LEAD_STATUS.contacting : LEAD_STATUS.ready;
        const [updatedLead] = await transaction.update(leads).set({ status: nextLeadStatus, ...(input.deliveryState === 'accepted' ? { lastContactedAt: new Date() } : {}), updatedAt: new Date() })
          .where(and(eq(leads.id, input.firstOutreachLeadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.queued))).returning({ id: leads.id });
        if (updatedLead) await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: input.firstOutreachLeadId, fromStatus: LEAD_STATUS.queued, toStatus: nextLeadStatus, changedByUserId: input.actorUserId });
        else if (input.deliveryState === 'accepted') await transaction.update(leads).set({ lastContactedAt: new Date(), updatedAt: new Date() }).where(and(eq(leads.id, input.firstOutreachLeadId), eq(leads.organizationId, input.organizationId), eq(leads.status, LEAD_STATUS.contacting)));
      }
      let finalDeliveryState = row.deliveryState;
      if (row.direction === 'outbound' && input.externalMessageId) {
        const [conversation] = await transaction.select({ channelId: conversations.channelId, provider: conversations.provider }).from(conversations)
          .where(and(eq(conversations.id, row.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
        if (conversation?.provider === 'evolution' && conversation.channelId) {
          finalDeliveryState = await applyPendingEvolutionMessageStatuses(transaction, {
            organizationId: input.organizationId, channelId: conversation.channelId, messageId: row.id,
            externalMessageId: input.externalMessageId, currentState: row.deliveryState,
          });
        }
        if (finalDeliveryState !== row.deliveryState) {
          await transaction.update(messages).set({ deliveryState: finalDeliveryState })
            .where(and(eq(messages.id, row.id), eq(messages.organizationId, input.organizationId)));
        }
      }
      if (row.direction === 'outbound' && ['accepted', 'delivered', 'read'].includes(finalDeliveryState)) {
        const [audio] = await transaction.select({ id: messageAttachments.id, status: messageAttachments.status }).from(messageAttachments)
          .where(and(eq(messageAttachments.organizationId, input.organizationId), eq(messageAttachments.messageId, row.id), eq(messageAttachments.mediaType, 'audio'))).limit(1);
        if (audio?.status === 'available') await transaction.insert(outboxEvents).values({
          organizationId: input.organizationId,
          eventType: OUTBOUND_AUDIO_TRANSCRIPTION_EVENT,
          aggregateType: 'message',
          aggregateId: row.id,
          idempotencyKey: outboundAudioTranscriptionIdempotencyKey(row.id),
          payload: { organizationId: input.organizationId, conversationId: row.conversationId, messageId: row.id },
        }).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
      }
      const [actor] = row.actorUserId ? await transaction.select({ name: authUser.name }).from(authUser).where(eq(authUser.id, row.actorUserId)).limit(1) : [];
      const attachments = await transaction.select({ id: messageAttachments.id, mediaType: messageAttachments.mediaType, mimeType: messageAttachments.mimeType, fileName: messageAttachments.fileName, sizeBytes: messageAttachments.sizeBytes, status: messageAttachments.status }).from(messageAttachments)
        .where(and(eq(messageAttachments.messageId, row.id), eq(messageAttachments.organizationId, input.organizationId)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: `conversation.message_${finalDeliveryState}`, entityType: 'conversation', entityId: row.conversationId, correlationId: input.correlationId, afterState: { messageId: row.id, deliveryState: finalDeliveryState, externalMessageId: input.externalMessageId } });
      if (finalDeliveryState === 'failed' && row.direction === 'outbound') {
        const [conversation] = await transaction.select({ ownerUserId: conversations.ownerUserId }).from(conversations)
          .where(and(eq(conversations.id, row.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
        const recipientUserId = conversation?.ownerUserId ?? input.actorUserId;
        const [recipient] = await transaction.select({ userId: authMember.userId }).from(authMember)
          .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, recipientUserId))).limit(1);
        if (recipient) await transaction.insert(userNotifications).values({
          organizationId: input.organizationId,
          recipientUserId: recipient.userId,
          conversationId: row.conversationId,
          notificationType: USER_NOTIFICATION_TYPE.messageDeliveryFailed,
          idempotencyKey: `message-delivery-failed:${row.id}:${recipient.userId}`,
        }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      }
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: row.conversationId, occurredAt: row.occurredAt.toISOString() })})`);
      return new MessageRecordDto(row.id, row.direction, row.actorType, row.bodyText, finalDeliveryState, row.occurredAt.toISOString(), row.actorUserId, actor?.name ?? null, attachments.map((attachment) => new MessageAttachmentDto(attachment.id, attachment.mediaType, attachment.mimeType, attachment.fileName, attachment.sizeBytes, attachment.status)), null, false, row.providerMetadata, row.externalMessageId);
    });
  }

  async markOutboundAttachmentAvailable(organizationId: string, messageId: string, attachmentId: string, storageKey: string): Promise<boolean> {
    const rows = await database.update(messageAttachments).set({ storageKey, status: OUTBOUND_MEDIA_ATTACHMENT_STATUS.available, updatedAt: new Date() })
      .where(and(eq(messageAttachments.id, attachmentId), eq(messageAttachments.messageId, messageId), eq(messageAttachments.organizationId, organizationId), eq(messageAttachments.status, OUTBOUND_MEDIA_ATTACHMENT_STATUS.pending)))
      .returning({ id: messageAttachments.id });
    return rows.length === 1;
  }

  async markOutboundAttachmentFailed(organizationId: string, messageId: string, attachmentId: string): Promise<void> {
    await database.update(messageAttachments).set({ status: OUTBOUND_MEDIA_ATTACHMENT_STATUS.failed, lastErrorCode: OUTBOUND_MEDIA_ERROR.storageFailed, updatedAt: new Date() })
      .where(and(eq(messageAttachments.id, attachmentId), eq(messageAttachments.messageId, messageId), eq(messageAttachments.organizationId, organizationId), eq(messageAttachments.status, OUTBOUND_MEDIA_ATTACHMENT_STATUS.pending)));
  }
}
