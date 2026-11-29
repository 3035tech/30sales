import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { requestContext } from '../common/request-context';
import { agentSettings, assistantProfiles, auditEvents, businessLineMembers, businessLines, closerEventSlaPolicies, closerEvents, conversationGroupParticipants, conversations, evolutionGroupMetadata, evolutionHistoryBatches, externalRecords, handoffs, inboxEvents, jobs, leadContacts, leads, messageAttachments, messages, messagingChannels, opportunities, outboxEvents, people, userNotifications, type JsonValue } from '../db/schema';
import { member as authMember } from '../db/auth-schema';
import type { WebhookChannelDto } from './webhooks.dto';
import { EvolutionChatStateDto, EvolutionContactUpdateDto, EvolutionGroupMetadataDto, EvolutionGroupParticipantsUpdateDto, EvolutionHistoryBatchDto, EvolutionMessageMutationDto, EvolutionMessageStatusReviewEventDto, IncomingWhatsappMessageDto, InterpretationFailureSignalDto, ProviderWebhookEventDto, WhatsappMessageStatusDto, type EvolutionMessageStatusMatchOutcome, type EvolutionPollResults } from './webhooks.dto';
import { hasOrganizationRole, ORGANIZATION_CLOSER_ROLES, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { INBOX_ACTIVE_CONVERSATION_STATUSES } from '../inbox/inbox.constants';
import { EVOLUTION_STATUS_RECONCILIATION, META_EXTERNAL_RECORD_TYPE, PROVIDER_EVENT_FAMILY, PROVIDER_MESSAGE_DELIVERY_STATES, PROVIDER_MESSAGE_STATUS_EVENT, WEBHOOK_EVENT_PROCESSING_STATE } from './provider-webhook-events.constants';
import { USER_NOTIFICATION_TYPE } from '../notifications/notifications.constants';
import { CHANNEL_PROVIDER } from '../channels/channels.constants';
import { applyPendingEvolutionMessageStatuses } from './pending-message-statuses';

type WebhooksTransaction = Parameters<Parameters<typeof database.transaction>[0]>[0];
type OutboundMessageStatusTarget = { id: string; conversationId: string; deliveryState: string; ownerUserId: string | null; businessLineId: string | null };

function readableEvolutionGroupName(value: string | null | undefined): string | null {
  const name = value?.trim();
  return name && !name.endsWith('@g.us') ? name : null;
}

function withRequestCorrelation(payload: { [key: string]: import('../db/schema').JsonValue }): { [key: string]: import('../db/schema').JsonValue } {
  const correlationId = requestContext.getStore()?.correlationId;
  return correlationId ? { ...payload, correlationId } : payload;
}

@Injectable()
export class WebhooksRepository {
  async enqueueEvolutionPollResultsRefresh(input: { organizationId: string; channelId: string; externalConversationId: string; pollMessageId: string; voteUpdateMessageId: string }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const [poll] = await transaction.select({ id: messages.id, providerMetadata: messages.providerMetadata, conversationId: conversations.id }).from(messages)
        .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId), eq(messages.externalMessageId, input.pollMessageId))).limit(1);
      if (!poll || poll.providerMetadata?.evolution?.richContent?.kind !== 'poll') return false;
      const [job] = await transaction.insert(jobs).values({ organizationId: input.organizationId, jobType: 'evolution.poll_results.refresh', aggregateType: 'message', aggregateId: poll.id, idempotencyKey: `evolution-poll:${input.channelId}:${input.voteUpdateMessageId}` }).onConflictDoNothing({ target: [jobs.organizationId, jobs.idempotencyKey] }).returning({ id: jobs.id });
      if (!job) return false;
      const providerMetadata = { ...poll.providerMetadata, evolution: { ...poll.providerMetadata?.evolution, richContent: { ...poll.providerMetadata.evolution.richContent, resultsStatus: 'pending' as const } } };
      await transaction.update(messages).set({ providerMetadata }).where(and(eq(messages.id, poll.id), eq(messages.organizationId, input.organizationId)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: poll.conversationId, occurredAt: new Date().toISOString() })})`);
      return true;
    });
  }

  async claimEvolutionPollResultsRefresh(): Promise<{ id: string; organizationId: string; pollMessageId: string; attempts: number } | null> {
    return database.transaction(async (transaction) => {
      const staleLock = new Date(Date.now() - 5 * 60_000);
      const [job] = await transaction.select({ id: jobs.id, organizationId: jobs.organizationId, pollMessageId: jobs.aggregateId, attempts: jobs.attempts }).from(jobs)
        .where(and(eq(jobs.jobType, 'evolution.poll_results.refresh'), or(and(eq(jobs.status, 'queued'), lte(jobs.availableAt, new Date())), and(eq(jobs.status, 'running'), lte(jobs.lockedAt, staleLock)))))
        .orderBy(jobs.availableAt, jobs.createdAt).for('update', { skipLocked: true }).limit(1);
      if (!job) return null;
      const [claimed] = await transaction.update(jobs).set({ status: 'running', attempts: sql`${jobs.attempts}::numeric + 1`, lockedAt: new Date(), lockedBy: 'evolution-poll-results', updatedAt: new Date() })
        .where(and(eq(jobs.id, job.id), eq(jobs.organizationId, job.organizationId))).returning({ id: jobs.id, organizationId: jobs.organizationId, pollMessageId: jobs.aggregateId, attempts: jobs.attempts });
      return claimed ? { ...claimed, attempts: Number(claimed.attempts) } : null;
    });
  }

  async evolutionPollResultsRefreshContext(input: { organizationId: string; pollMessageId: string }): Promise<{ channelId: string; externalConversationId: string | null; externalPollMessageId: string; providerChannelId: string; credentials: { ciphertext: string; iv: string; authTag: string } } | null> {
    const [row] = await database.select({ channelId: conversations.channelId, externalConversationId: conversations.externalConversationId, externalPollMessageId: messages.externalMessageId, provider: conversations.provider, providerChannelId: messagingChannels.providerChannelId, ciphertext: messagingChannels.credentialsCiphertext, iv: messagingChannels.credentialsIv, authTag: messagingChannels.credentialsAuthTag, contentKind: sql<string | null>`${messages.providerMetadata}->'evolution'->'richContent'->>'kind'` }).from(messages)
      .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(messages.id, input.pollMessageId), eq(messages.organizationId, input.organizationId), eq(conversations.organizationId, input.organizationId), eq(conversations.provider, 'evolution'), eq(messagingChannels.isActive, true))).limit(1);
    const channelId = row?.channelId;
    const externalConversationId = row?.externalConversationId;
    const externalPollMessageId = row?.externalPollMessageId;
    const ciphertext = row?.ciphertext;
    const iv = row?.iv;
    const authTag = row?.authTag;
    const providerChannelId = row?.providerChannelId;
    if (!row || row.contentKind !== 'poll' || typeof channelId !== 'string' || typeof externalConversationId !== 'string' || typeof externalPollMessageId !== 'string' || typeof ciphertext !== 'string' || typeof iv !== 'string' || typeof authTag !== 'string' || typeof providerChannelId !== 'string') return null;
    return { channelId, externalConversationId, externalPollMessageId, providerChannelId, credentials: { ciphertext, iv, authTag } };
  }

  async setEvolutionPollResultsStatus(input: { organizationId: string; pollMessageId: string; status: 'available' | 'unsupported' | 'failed'; results?: EvolutionPollResults }): Promise<void> {
    const [row] = await database.select({ providerMetadata: messages.providerMetadata, conversationId: conversations.id }).from(messages)
      .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
      .where(and(eq(messages.id, input.pollMessageId), eq(messages.organizationId, input.organizationId), eq(conversations.organizationId, input.organizationId))).limit(1);
    const richContent = row?.providerMetadata?.evolution?.richContent;
    if (!row || richContent?.kind !== 'poll') return;
    const resultOptions = input.results?.options;
    const options = resultOptions ? richContent.options.map((name) => {
      const update = resultOptions.find((entry) => entry.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase());
      return { name, count: update?.count ?? 0, voters: update?.voters ?? [] };
    }) : undefined;
    const providerMetadata = { ...row.providerMetadata, evolution: { ...row.providerMetadata?.evolution, richContent: { ...richContent, resultsStatus: input.status, ...(input.results && options ? { results: { updatedAt: input.results.updatedAt, options } } : {}) } } };
    await database.update(messages).set({ providerMetadata }).where(and(eq(messages.id, input.pollMessageId), eq(messages.organizationId, input.organizationId)));
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: row.conversationId, occurredAt: new Date().toISOString() })})`);
  }

  async completeEvolutionPollResultsRefresh(input: { id: string; organizationId: string }): Promise<void> {
    await database.update(jobs).set({ status: 'completed', lockedAt: null, lockedBy: null, completedAt: new Date(), updatedAt: new Date(), lastErrorCode: null }).where(and(eq(jobs.id, input.id), eq(jobs.organizationId, input.organizationId), eq(jobs.status, 'running')));
  }

  async failEvolutionPollResultsRefresh(input: { id: string; organizationId: string; pollMessageId: string; attempts: number; errorCode: 'EVOLUTION_POLL_RESULTS_UNAVAILABLE' | 'EVOLUTION_POLL_RESULTS_FAILED' }): Promise<void> {
    const retry = input.attempts < 5;
    await database.update(jobs).set({ status: retry ? 'queued' : 'failed', availableAt: new Date(Date.now() + Math.min(300_000, 2 ** input.attempts * 5_000)), lockedAt: null, lockedBy: null, lastErrorCode: input.errorCode, updatedAt: new Date() }).where(and(eq(jobs.id, input.id), eq(jobs.organizationId, input.organizationId), eq(jobs.status, 'running')));
    if (!retry) await this.setEvolutionPollResultsStatus({ organizationId: input.organizationId, pollMessageId: input.pollMessageId, status: 'failed' });
  }

  async publishEvolutionPresence(input: { organizationId: string; channelId: string; externalConversationId: string; state: 'composing' | 'recording' | 'paused' | 'available' | 'unavailable'; participantId: string | null }): Promise<boolean> {
    const [conversation] = await database.select({ id: conversations.id }).from(conversations)
      .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId))).limit(1);
    if (!conversation) return false;
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ type: 'presence', organizationId: input.organizationId, conversationId: conversation.id, state: input.state, participantId: input.participantId, occurredAt: new Date().toISOString() })})`);
    return true;
  }

  async enqueueEvolutionHistoryBatch(input: { organizationId: string; channelId: string; externalEventId: string; payloadCiphertext: string; payloadIv: string; payloadAuthTag: string }): Promise<boolean> {
    const [batch] = await database.insert(evolutionHistoryBatches).values(input).onConflictDoNothing({ target: [evolutionHistoryBatches.organizationId, evolutionHistoryBatches.externalEventId] }).returning({ id: evolutionHistoryBatches.id });
    return Boolean(batch);
  }

  async claimEvolutionHistoryBatch(): Promise<EvolutionHistoryBatchDto | null> {
    return database.transaction(async (transaction) => {
      const staleLock = new Date(Date.now() - 5 * 60_000);
      const [batch] = await transaction.select().from(evolutionHistoryBatches)
        .where(or(and(eq(evolutionHistoryBatches.status, 'queued'), sql`${evolutionHistoryBatches.availableAt} <= now()`), and(eq(evolutionHistoryBatches.status, 'processing'), sql`${evolutionHistoryBatches.lockedAt} < ${staleLock}`)))
        .orderBy(evolutionHistoryBatches.availableAt, evolutionHistoryBatches.createdAt).for('update', { skipLocked: true }).limit(1);
      if (!batch) return null;
      const [updated] = await transaction.update(evolutionHistoryBatches).set({ status: 'processing', attempts: batch.attempts + 1, lockedAt: new Date() })
        .where(and(eq(evolutionHistoryBatches.id, batch.id), eq(evolutionHistoryBatches.organizationId, batch.organizationId))).returning();
      return updated ? { id: updated.id, organizationId: updated.organizationId, channelId: updated.channelId, externalEventId: updated.externalEventId, payloadCiphertext: updated.payloadCiphertext, payloadIv: updated.payloadIv, payloadAuthTag: updated.payloadAuthTag, attempts: updated.attempts } : null;
    });
  }

  async completeEvolutionHistoryBatch(input: Pick<EvolutionHistoryBatchDto, 'id' | 'organizationId'>): Promise<void> {
    await database.update(evolutionHistoryBatches).set({ status: 'completed', payloadCiphertext: '', payloadIv: '', payloadAuthTag: '', lockedAt: null, completedAt: new Date(), lastErrorCode: null })
      .where(and(eq(evolutionHistoryBatches.id, input.id), eq(evolutionHistoryBatches.organizationId, input.organizationId), eq(evolutionHistoryBatches.status, 'processing')));
  }

  async failEvolutionHistoryBatch(input: Pick<EvolutionHistoryBatchDto, 'id' | 'organizationId' | 'attempts'>, errorCode: string): Promise<void> {
    const terminal = input.attempts >= 5;
    const backoffSeconds = Math.min(300, 2 ** input.attempts * 5);
    await database.update(evolutionHistoryBatches).set({ status: terminal ? 'failed' : 'queued', ...(terminal ? { payloadCiphertext: '', payloadIv: '', payloadAuthTag: '' } : { availableAt: new Date(Date.now() + backoffSeconds * 1000) }), lockedAt: null, lastErrorCode: errorCode })
      .where(and(eq(evolutionHistoryBatches.id, input.id), eq(evolutionHistoryBatches.organizationId, input.organizationId), eq(evolutionHistoryBatches.status, 'processing')));
  }

  async recordHistoricalIncomingMessage(input: IncomingWhatsappMessageDto): Promise<'created' | 'duplicate' | 'unmatched'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, input.provider), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
      if (!conversation) return 'unmatched';
      const [message] = await transaction.insert(messages).values({ organizationId: input.organizationId, conversationId: conversation.id, externalMessageId: input.externalMessageId, direction: 'inbound', actorType: 'contact', bodyText: input.bodyText, providerMetadata: input.evolutionMetadata ? { [input.provider]: input.evolutionMetadata } : undefined, deliveryState: 'received', occurredAt: input.occurredAt })
        .onConflictDoNothing({ target: [messages.organizationId, messages.conversationId, messages.externalMessageId] }).returning({ id: messages.id });
      if (!message) return 'duplicate';
      if (input.media) await transaction.insert(messageAttachments).values({ organizationId: input.organizationId, messageId: message.id, channelId: input.channelId, provider: input.provider, mediaType: input.media.mediaType, sourceMediaId: input.media.sourceMediaId, sourceCiphertext: input.media.sourceCiphertext, sourceIv: input.media.sourceIv, sourceAuthTag: input.media.sourceAuthTag, mimeType: input.media.mimeType, fileName: input.media.fileName, sizeBytes: input.media.sizeBytes, sha256: input.media.sha256 });
      await transaction.update(conversations).set({ lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${input.occurredAt}), ${input.occurredAt})`, updatedAt: new Date() })
        .where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: input.occurredAt.toISOString() })})`);
      return 'created';
    });
  }

  async recordEvolutionOutgoingMessage(input: IncomingWhatsappMessageDto): Promise<'created' | 'duplicate'> {
    if (input.provider !== 'evolution') return 'duplicate';
    return database.transaction(async (transaction) => {
      const eventId = `${input.channelId}:${input.externalConversationId}:${input.externalMessageId}`;
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId, provider: 'evolution', externalEventId: eventId,
        eventType: 'evolution.messages.outgoing_echo', payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, messageType: input.messageType, direction: 'outbound' }),
        status: 'processed', attempts: '1', processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      const [channel] = await transaction.select({ id: messagingChannels.id }).from(messagingChannels)
        .where(and(eq(messagingChannels.id, input.channelId), eq(messagingChannels.organizationId, input.organizationId), eq(messagingChannels.provider, 'evolution'), eq(messagingChannels.isActive, true))).limit(1);
      if (!channel) return 'duplicate';
      const lockKey = `${input.organizationId}:${input.channelId}:${input.externalConversationId}`;
      await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}), 0)`);
      let [conversation] = await transaction.select({ id: conversations.id, displayName: conversations.displayName }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);

      let cachedGroupName: string | null = null;
      if (input.conversationType === 'group') {
        const [metadata] = await transaction.select({ displayName: evolutionGroupMetadata.displayName }).from(evolutionGroupMetadata)
          .where(and(eq(evolutionGroupMetadata.organizationId, input.organizationId), eq(evolutionGroupMetadata.channelId, input.channelId), eq(evolutionGroupMetadata.groupJid, input.externalConversationId))).limit(1);
        cachedGroupName = metadata?.displayName ?? null;
        const incomingGroupName = readableEvolutionGroupName(input.displayName);
        if (incomingGroupName && input.providerRecipientId) {
          await transaction.insert(evolutionGroupMetadata).values({ organizationId: input.organizationId, channelId: input.channelId, groupJid: input.providerRecipientId, displayName: incomingGroupName, updatedAt: new Date() })
            .onConflictDoUpdate({ target: [evolutionGroupMetadata.organizationId, evolutionGroupMetadata.channelId, evolutionGroupMetadata.groupJid], set: { displayName: incomingGroupName, updatedAt: new Date() } });
          cachedGroupName = incomingGroupName;
        }
      }
      const groupDisplayName = input.conversationType === 'group'
        ? readableEvolutionGroupName(input.displayName) ?? cachedGroupName ?? readableEvolutionGroupName(conversation?.displayName) ?? input.displayName
        : null;
      if (!conversation && input.conversationType === 'group') {
        [conversation] = await transaction.insert(conversations).values({
          organizationId: input.organizationId, provider: 'evolution', externalConversationId: input.externalConversationId,
          channelId: input.channelId, conversationType: 'group', displayName: groupDisplayName,
          providerRecipientId: input.providerRecipientId, status: 'open', automationMode: 'paused', lastMessageAt: input.occurredAt,
        }).returning({ id: conversations.id, displayName: conversations.displayName });
      }

      if (!conversation && input.conversationType === 'direct' && input.senderPhone) {
        const phoneDigits = input.senderPhone.replace(/\D/g, '');
        const storedPhone = sql`regexp_replace(coalesce(${people.phone}, ''), '[^0-9]', '', 'g')`;
        let [person] = await transaction.select({ id: people.id }).from(people)
          .where(and(eq(people.organizationId, input.organizationId), sql`${storedPhone} = ${phoneDigits}`)).orderBy(people.createdAt, people.id).limit(1);
        if (!person) {
          [person] = await transaction.insert(people).values({ organizationId: input.organizationId, name: `+${phoneDigits}`, phone: `+${phoneDigits}` }).returning({ id: people.id });
        }
        if (person) [conversation] = await transaction.insert(conversations).values({
          organizationId: input.organizationId, provider: 'evolution', externalConversationId: input.externalConversationId,
          channelId: input.channelId, personId: person.id, status: 'open', automationMode: 'human', lastMessageAt: input.occurredAt,
        }).onConflictDoNothing({ target: [conversations.organizationId, conversations.provider, conversations.externalConversationId] }).returning({ id: conversations.id, displayName: conversations.displayName });
        if (!conversation) [conversation] = await transaction.select({ id: conversations.id, displayName: conversations.displayName }).from(conversations)
          .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
      }
      if (!conversation) return 'duplicate';

      const [alreadyRecorded] = await transaction.select({ id: messages.id }).from(messages)
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.conversationId, conversation.id), eq(messages.externalMessageId, input.externalMessageId))).limit(1);
      if (alreadyRecorded) return 'duplicate';

      const metadata = { ...(input.evolutionMetadata ?? {}), source: 'provider_echo' as const };
      const candidateSends = await transaction.select({ id: messages.id }).from(messages)
        .where(and(
          eq(messages.organizationId, input.organizationId), eq(messages.conversationId, conversation.id),
          eq(messages.direction, 'outbound'), eq(messages.actorType, 'user'), eq(messages.deliveryState, 'requested'),
          isNull(messages.externalMessageId), input.bodyText ? eq(messages.bodyText, input.bodyText) : isNull(messages.bodyText),
          gte(messages.occurredAt, new Date(input.occurredAt.getTime() - 120_000)),
          lte(messages.occurredAt, new Date(input.occurredAt.getTime() + 120_000)),
        )).limit(10).for('update');
      const pendingSends: typeof candidateSends = [];
      for (const candidate of candidateSends) {
        const candidateAttachments = await transaction.select({ mediaType: messageAttachments.mediaType }).from(messageAttachments)
          .where(and(eq(messageAttachments.organizationId, input.organizationId), eq(messageAttachments.messageId, candidate.id)));
        const attachmentsMatch = input.media
          ? candidateAttachments.length === 1 && candidateAttachments[0].mediaType === input.media.mediaType
          : candidateAttachments.length === 0;
        if (attachmentsMatch) pendingSends.push(candidate);
        if (pendingSends.length > 1) break;
      }
      if (pendingSends.length === 1) {
        const [reconciled] = await transaction.update(messages).set({
          externalMessageId: input.externalMessageId, deliveryState: 'accepted',
          providerMetadata: { evolution: metadata },
        }).where(and(eq(messages.id, pendingSends[0].id), eq(messages.organizationId, input.organizationId), isNull(messages.externalMessageId)))
          .returning({ id: messages.id });
        if (reconciled) {
          await this.applyPendingStatusesToOutgoingMessage(transaction, {
            organizationId: input.organizationId,
            channelId: input.channelId,
            messageId: reconciled.id,
            externalMessageId: input.externalMessageId,
          });
          await transaction.update(conversations).set({ lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${input.occurredAt}), ${input.occurredAt})`, updatedAt: new Date() })
            .where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
          await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: input.occurredAt.toISOString() })})`);
          return 'created';
        }
      }
      const [message] = await transaction.insert(messages).values({
        organizationId: input.organizationId, conversationId: conversation.id, externalMessageId: input.externalMessageId,
        direction: 'outbound', actorType: 'user', bodyText: input.bodyText, providerMetadata: { evolution: metadata },
        deliveryState: 'accepted', occurredAt: input.occurredAt,
      }).onConflictDoNothing({ target: [messages.organizationId, messages.conversationId, messages.externalMessageId] }).returning({ id: messages.id });
      if (!message) return 'duplicate';
      await this.applyPendingStatusesToOutgoingMessage(transaction, {
        organizationId: input.organizationId,
        channelId: input.channelId,
        messageId: message.id,
        externalMessageId: input.externalMessageId,
      });
      if (input.media) await transaction.insert(messageAttachments).values({
        organizationId: input.organizationId, messageId: message.id, channelId: input.channelId, provider: 'evolution',
        mediaType: input.media.mediaType, sourceMediaId: input.media.sourceMediaId, sourceCiphertext: input.media.sourceCiphertext,
        sourceIv: input.media.sourceIv, sourceAuthTag: input.media.sourceAuthTag, mimeType: input.media.mimeType,
        fileName: input.media.fileName, sizeBytes: input.media.sizeBytes, sha256: input.media.sha256,
      });
      await transaction.update(conversations).set({
        lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${input.occurredAt}), ${input.occurredAt})`, updatedAt: new Date(),
      }).where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: input.occurredAt.toISOString() })})`);
      return 'created';
    });
  }

  private async applyPendingStatusesToOutgoingMessage(
    transaction: WebhooksTransaction,
    input: { organizationId: string; channelId: string; messageId: string; externalMessageId: string },
  ): Promise<void> {
    const deliveryState = await applyPendingEvolutionMessageStatuses(transaction, {
      ...input,
      currentState: 'accepted',
    });
    if (deliveryState === 'accepted') return;
    await transaction.update(messages).set({ deliveryState })
      .where(and(eq(messages.id, input.messageId), eq(messages.organizationId, input.organizationId)));
  }

  async recordEvolutionChatState(input: EvolutionChatStateDto): Promise<'updated' | 'unmatched' | 'duplicate'> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId,
        provider: 'evolution',
        externalEventId: input.externalEventId,
        eventType: 'evolution.chat.state',
        payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.chat }),
        status: 'processed', attempts: '1', processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
      if (!conversation) return 'unmatched';
      await transaction.update(conversations).set({
        ...(input.archived === null ? {} : { providerArchived: input.archived }),
        ...(input.pinned === null ? {} : { providerPinned: input.pinned }),
        ...(input.unreadCount === null ? {} : { providerUnreadCount: input.unreadCount }),
        ...(input.deleted === null ? {} : { providerDeleted: input.deleted }),
        updatedAt: new Date(),
      }).where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
      return 'updated';
    });
  }

  async recordEvolutionGroupMetadata(input: EvolutionGroupMetadataDto): Promise<'updated' | 'duplicate'> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId, provider: 'evolution', externalEventId: input.externalEventId,
        eventType: 'evolution.group.metadata', payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.group }),
        status: 'processed', attempts: '1', processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';
      await transaction.insert(evolutionGroupMetadata).values({ organizationId: input.organizationId, channelId: input.channelId, groupJid: input.providerRecipientId, displayName: input.displayName, updatedAt: new Date() })
        .onConflictDoUpdate({ target: [evolutionGroupMetadata.organizationId, evolutionGroupMetadata.channelId, evolutionGroupMetadata.groupJid], set: { displayName: input.displayName, updatedAt: new Date() } });
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.conversationType, 'group'), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
      if (!conversation) return 'updated';
      await transaction.update(conversations).set({ displayName: input.displayName, providerRecipientId: input.providerRecipientId, updatedAt: new Date() })
        .where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
      return 'updated';
    });
  }

  async recordEvolutionGroupParticipants(input: EvolutionGroupParticipantsUpdateDto): Promise<'updated' | 'unmatched' | 'duplicate'> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId, provider: 'evolution', externalEventId: input.externalEventId,
        eventType: 'evolution.group.participants.update', payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.group, participantCount: input.participants.length }),
        status: 'processed', attempts: '1', processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.conversationType, 'group'), eq(conversations.externalConversationId, input.externalConversationId)))
        .for('update').limit(1);
      if (!conversation) return 'unmatched';
      for (const participant of input.participants) {
        const present = participant.action !== 'remove';
        const isAdmin = participant.action === 'promote' ? true : participant.action === 'demote' ? false : undefined;
        await transaction.insert(conversationGroupParticipants).values({
          organizationId: input.organizationId, conversationId: conversation.id, provider: 'evolution',
          externalParticipantId: participant.externalParticipantId, phone: participant.phone,
          displayName: participant.displayName, isPresent: present, ...(isAdmin === undefined ? {} : { isAdmin }), updatedAt: new Date(),
        }).onConflictDoUpdate({
          target: [conversationGroupParticipants.organizationId, conversationGroupParticipants.conversationId, conversationGroupParticipants.provider, conversationGroupParticipants.externalParticipantId],
          set: { phone: participant.phone, displayName: participant.displayName, isPresent: present, ...(isAdmin === undefined ? {} : { isAdmin }), updatedAt: new Date() },
        });
      }
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
      return 'updated';
    });
  }

  async findEvolutionChannel(channelId: string): Promise<WebhookChannelDto | null> {
    const [row] = await database.select({ id: messagingChannels.id, organizationId: messagingChannels.organizationId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, isActive: messagingChannels.isActive, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
      .from(messagingChannels).where(and(eq(messagingChannels.id, channelId), eq(messagingChannels.provider, 'evolution'), isNull(messagingChannels.deletedAt))).limit(1);
    return row ?? null;
  }

  async findCloudChannel(phoneNumberId: string): Promise<WebhookChannelDto | null> {
    const rows = await database.select({ id: messagingChannels.id, organizationId: messagingChannels.organizationId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, isActive: messagingChannels.isActive, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
      .from(messagingChannels).where(and(eq(messagingChannels.providerChannelId, phoneNumberId), eq(messagingChannels.provider, 'whatsapp_cloud_api'), isNull(messagingChannels.deletedAt))).limit(2);
    return rows.length === 1 ? rows[0] : null;
  }

  async findCloudAccountChannel(accountId: string): Promise<WebhookChannelDto | null> {
    const rows = await database.select({ id: messagingChannels.id, organizationId: messagingChannels.organizationId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, isActive: messagingChannels.isActive, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
      .from(messagingChannels).where(and(eq(messagingChannels.providerAccountId, accountId), eq(messagingChannels.provider, 'whatsapp_cloud_api'), isNull(messagingChannels.deletedAt))).limit(2);
    return rows.length === 1 ? rows[0] : null;
  }

  async recordProviderEvent(input: ProviderWebhookEventDto): Promise<'created' | 'duplicate'> {
    const [event] = await database.insert(inboxEvents).values({
      organizationId: input.organizationId,
      provider: input.provider,
      externalEventId: input.externalEventId,
      eventType: input.eventType,
      payloadHash: input.payloadHash,
      payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: input.eventFamily }),
      status: 'processed',
      attempts: '1',
      processedAt: new Date(),
    }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
    return event ? 'created' : 'duplicate';
  }

  async recordUnmatchedMessageStatus(input: WhatsappMessageStatusDto): Promise<'created' | 'duplicate'> {
    return database.transaction(async (transaction) => {
      const isEvolutionStatus = input.provider === CHANNEL_PROVIDER.evolution;
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId,
        provider: input.provider,
        externalEventId: input.externalEventId,
        eventType: PROVIDER_MESSAGE_STATUS_EVENT.unmatched,
        payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, externalMessageId: input.externalMessageId, deliveryState: input.deliveryState }),
        status: isEvolutionStatus ? WEBHOOK_EVENT_PROCESSING_STATE.pending : WEBHOOK_EVENT_PROCESSING_STATE.processed,
        attempts: String(EVOLUTION_STATUS_RECONCILIATION.initialAttempts),
        processedAt: isEvolutionStatus ? null : new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, deliveryState: messages.deliveryState, ownerUserId: conversations.ownerUserId, businessLineId: messagingChannels.businessLineId })
        .from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.externalMessageId, input.externalMessageId), eq(messages.direction, 'outbound'), eq(conversations.provider, input.provider), eq(conversations.channelId, input.channelId)))
        .for('update').limit(1);
      if (!message) return 'created';

      await transaction.update(inboxEvents).set({ eventType: PROVIDER_MESSAGE_STATUS_EVENT.matched, status: WEBHOOK_EVENT_PROCESSING_STATE.processed, processedAt: new Date(), lastErrorCode: null, payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, messageId: message.id, deliveryState: input.deliveryState }) })
        .where(and(eq(inboxEvents.id, event.id), eq(inboxEvents.organizationId, input.organizationId)));
      await this.applyMessageStatus(transaction, input, message);
      return 'created';
    });
  }

  async reconcilePendingEvolutionMessageStatuses(): Promise<{ readonly reconciled: number; readonly reviewEvents: EvolutionMessageStatusReviewEventDto[] }> {
    return database.transaction(async (transaction) => {
      const retryBefore = new Date(Date.now() - EVOLUTION_STATUS_RECONCILIATION.initialRetryDelayMs);
      const pendingEvents = await transaction.select({
        id: inboxEvents.id,
        organizationId: inboxEvents.organizationId,
        externalEventId: inboxEvents.externalEventId,
        payloadHash: inboxEvents.payloadHash,
        payloadRedacted: inboxEvents.payloadRedacted,
        receivedAt: inboxEvents.receivedAt,
        attempts: inboxEvents.attempts,
      }).from(inboxEvents).where(and(
        eq(inboxEvents.provider, CHANNEL_PROVIDER.evolution),
        eq(inboxEvents.eventType, PROVIDER_MESSAGE_STATUS_EVENT.unmatched),
        eq(inboxEvents.status, WEBHOOK_EVENT_PROCESSING_STATE.pending),
        lte(inboxEvents.receivedAt, retryBefore),
      )).orderBy(inboxEvents.receivedAt).for('update', { skipLocked: true }).limit(EVOLUTION_STATUS_RECONCILIATION.batchSize);

      let reconciled = 0;
      const reviewEvents: EvolutionMessageStatusReviewEventDto[] = [];
      for (const event of pendingEvents) {
        const payload = this.asJsonRecord(event.payloadRedacted);
        const channelId = typeof payload?.channelId === 'string' ? payload.channelId : null;
        const externalMessageId = typeof payload?.externalMessageId === 'string' ? payload.externalMessageId : null;
        const deliveryState = PROVIDER_MESSAGE_DELIVERY_STATES.find((state) => state === payload?.deliveryState) ?? null;
        const correlationId = typeof payload?.correlationId === 'string' ? payload.correlationId : null;
        const attempts = Number(event.attempts) + EVOLUTION_STATUS_RECONCILIATION.attemptIncrement;
        const invalidPayload = !channelId || !externalMessageId || !deliveryState;

        if (invalidPayload) {
          await transaction.update(inboxEvents).set({ status: WEBHOOK_EVENT_PROCESSING_STATE.failed, attempts: String(attempts), processedAt: new Date(), lastErrorCode: EVOLUTION_STATUS_RECONCILIATION.invalidPayloadErrorCode })
            .where(and(eq(inboxEvents.id, event.id), eq(inboxEvents.organizationId, event.organizationId), eq(inboxEvents.status, WEBHOOK_EVENT_PROCESSING_STATE.pending)));
          reviewEvents.push(new EvolutionMessageStatusReviewEventDto(event.id, event.organizationId, attempts, EVOLUTION_STATUS_RECONCILIATION.invalidPayloadErrorCode, Math.max(0, Math.floor((Date.now() - event.receivedAt.getTime()) / 1000)), channelId, correlationId, deliveryState, externalMessageId ? this.externalMessageIdFingerprint(externalMessageId) : null));
          continue;
        }

        const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, deliveryState: messages.deliveryState, ownerUserId: conversations.ownerUserId, businessLineId: messagingChannels.businessLineId })
          .from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
          .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
          .where(and(eq(messages.organizationId, event.organizationId), eq(messages.externalMessageId, externalMessageId), eq(messages.direction, 'outbound'), eq(conversations.provider, CHANNEL_PROVIDER.evolution), eq(conversations.channelId, channelId)))
          .for('update').limit(1);

        if (message) {
          const status = new WhatsappMessageStatusDto(event.organizationId, channelId, CHANNEL_PROVIDER.evolution, externalMessageId, event.externalEventId, deliveryState, event.receivedAt, event.payloadHash);
          await this.applyMessageStatus(transaction, status, message);
          await transaction.update(inboxEvents).set({
            eventType: PROVIDER_MESSAGE_STATUS_EVENT.matched,
            status: WEBHOOK_EVENT_PROCESSING_STATE.processed,
            attempts: String(attempts),
            processedAt: new Date(),
            lastErrorCode: null,
            payloadRedacted: withRequestCorrelation({ channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, messageId: message.id, deliveryState, ...(correlationId ? { correlationId } : {}) }),
          }).where(and(eq(inboxEvents.id, event.id), eq(inboxEvents.organizationId, event.organizationId), eq(inboxEvents.status, WEBHOOK_EVENT_PROCESSING_STATE.pending)));
          reconciled += 1;
          continue;
        }

        const exhausted = attempts >= EVOLUTION_STATUS_RECONCILIATION.maximumAttempts;
        let matchOutcome: EvolutionMessageStatusMatchOutcome | null = null;
        if (exhausted) {
          const [otherChannelMessage] = await transaction.select({ id: messages.id }).from(messages)
            .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
            .where(and(
              eq(messages.organizationId, event.organizationId),
              eq(messages.externalMessageId, externalMessageId),
              eq(messages.direction, 'outbound'),
              eq(conversations.provider, CHANNEL_PROVIDER.evolution),
              ne(conversations.channelId, channelId),
            )).limit(1);
          matchOutcome = otherChannelMessage ? 'other_channel' : 'no_outbound_in_organization';
        }
        await transaction.update(inboxEvents).set({
          status: exhausted ? WEBHOOK_EVENT_PROCESSING_STATE.failed : WEBHOOK_EVENT_PROCESSING_STATE.pending,
          attempts: String(attempts),
          processedAt: exhausted ? new Date() : null,
          lastErrorCode: exhausted ? EVOLUTION_STATUS_RECONCILIATION.unmatchedErrorCode : null,
        }).where(and(eq(inboxEvents.id, event.id), eq(inboxEvents.organizationId, event.organizationId), eq(inboxEvents.status, WEBHOOK_EVENT_PROCESSING_STATE.pending)));
        if (exhausted) reviewEvents.push(new EvolutionMessageStatusReviewEventDto(event.id, event.organizationId, attempts, EVOLUTION_STATUS_RECONCILIATION.unmatchedErrorCode, Math.max(0, Math.floor((Date.now() - event.receivedAt.getTime()) / 1000)), channelId, correlationId, deliveryState, this.externalMessageIdFingerprint(externalMessageId), matchOutcome));
      }
      return { reconciled, reviewEvents };
    });
  }

  private asJsonRecord(value: JsonValue): Record<string, JsonValue> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  }

  private externalMessageIdFingerprint(externalMessageId: string): string {
    return createHash('sha256').update(externalMessageId).digest('hex').slice(0, 16);
  }

  async updateKnownEvolutionContact(input: EvolutionContactUpdateDto): Promise<'updated' | 'duplicate' | 'unmatched'> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId,
        provider: 'evolution',
        externalEventId: input.externalEventId,
        eventType: 'evolution.contacts.updated',
        payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.contact }),
        status: 'processed',
        attempts: '1',
        processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      const externalConversationId = `${input.channelId}:${input.phoneDigits}`;
      const [conversation] = await transaction.select({ personId: conversations.personId }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, externalConversationId))).limit(1);
      if (!conversation?.personId || !input.displayName) return 'unmatched';
      await transaction.update(people).set({ name: input.displayName, updatedAt: new Date() })
        .where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId)));
      return 'updated';
    });
  }

  async findChannel(channelId: string): Promise<WebhookChannelDto | null> {
    const [row] = await database.select({ id: messagingChannels.id, organizationId: messagingChannels.organizationId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, operationMode: messagingChannels.operationMode, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, isActive: messagingChannels.isActive, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
      .from(messagingChannels).where(and(eq(messagingChannels.id, channelId), isNull(messagingChannels.deletedAt))).limit(1);
    return row ?? null;
  }

  async recordInterpretationFailure(input: InterpretationFailureSignalDto): Promise<'created' | 'escalated' | 'already_urgent' | 'duplicate' | 'unmatched' | 'unroutable'> {
    return database.transaction(async (transaction) => {
      const [source] = await transaction.select({ messageId: messages.id, conversationId: conversations.id, opportunityId: conversations.opportunityId, occurredAt: messages.occurredAt, bodyText: messages.bodyText })
        .from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.externalMessageId, input.input.externalMessageId), eq(messages.direction, 'inbound'), eq(conversations.channelId, input.channelId), eq(conversations.provider, input.provider), eq(conversations.externalConversationId, input.input.externalConversationId))).limit(1);
      if (!source) return 'unmatched';
      if (!source.opportunityId) return 'unroutable';

      const [slaPolicy] = await transaction.select({ targetMinutes: closerEventSlaPolicies.targetMinutes, escalateToManagers: closerEventSlaPolicies.escalateToManagers }).from(closerEventSlaPolicies)
        .where(and(eq(closerEventSlaPolicies.organizationId, input.organizationId), eq(closerEventSlaPolicies.eventType, 'interpretation_failure'))).limit(1);
      const dueAt = slaPolicy ? new Date(source.occurredAt.getTime() + slaPolicy.targetMinutes * 60_000) : null;
      const slaEscalateToManagers = slaPolicy?.escalateToManagers ?? false;

      const [opportunity] = await transaction.select({ ownerUserId: opportunities.ownerUserId, stage: opportunities.stage }).from(opportunities)
        .where(and(eq(opportunities.id, source.opportunityId), eq(opportunities.organizationId, input.organizationId))).limit(1);
      if (!opportunity?.ownerUserId || ['won', 'lost'].includes(opportunity.stage)) return 'unroutable';
      const [acceptedHandoff] = await transaction.select({ id: handoffs.id }).from(handoffs)
        .where(and(eq(handoffs.organizationId, input.organizationId), eq(handoffs.opportunityId, source.opportunityId), eq(handoffs.status, 'accepted'))).limit(1);
      const [membership] = await transaction.select({ role: authMember.role }).from(authMember)
        .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, opportunity.ownerUserId))).limit(1);
      const hasCloserRole = membership ? hasOrganizationRole(membership.role, ORGANIZATION_CLOSER_ROLES) : false;
      if (!acceptedHandoff && !hasCloserRole) return 'unroutable';

      const externalEventId = 'agent.interpretation_failure:' + input.channelId + ':' + input.input.externalMessageId;
      const [inboxEvent] = await transaction.insert(inboxEvents).values({ organizationId: input.organizationId, provider: input.provider, externalEventId, eventType: 'agent.interpretation_failure', payloadHash: input.payloadHash, payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, sourceMessageId: source.messageId }), status: 'processed', attempts: '1', processedAt: new Date() })
        .onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!inboxEvent) return 'duplicate';

      const idempotencyKey = 'lead-reply:' + source.messageId;
      const [existing] = await transaction.select({ id: closerEvents.id, eventType: closerEvents.eventType }).from(closerEvents)
        .where(and(eq(closerEvents.organizationId, input.organizationId), eq(closerEvents.idempotencyKey, idempotencyKey))).limit(1);
      let eventId = existing?.id;
      const outcome: 'created' | 'escalated' = existing ? 'escalated' : 'created';
      if (existing?.eventType === 'human_requested') return 'already_urgent';
      const summary = input.input.reason;
      if (existing) {
        await transaction.update(closerEvents).set({ eventType: 'interpretation_failure', priority: 'urgent', status: 'new', summary, dueAt, slaNotifiedAt: null, slaEscalateToManagers, acknowledgedAt: null, snoozedUntil: null, resolvedAt: null, updatedAt: new Date() })
          .where(and(eq(closerEvents.id, existing.id), eq(closerEvents.organizationId, input.organizationId)));
      } else {
        const [created] = await transaction.insert(closerEvents).values({ organizationId: input.organizationId, eventType: 'interpretation_failure', priority: 'urgent', status: 'new', idempotencyKey, conversationId: source.conversationId, opportunityId: source.opportunityId, sourceMessageId: source.messageId, assignedToUserId: opportunity.ownerUserId, summary, evidence: source.bodyText, occurredAt: source.occurredAt, dueAt, slaEscalateToManagers }).returning({ id: closerEvents.id });
        eventId = created.id;
      }
      if (eventId) await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorType: 'system', action: existing ? 'closer_event.escalated' : 'closer_event.created', entityType: 'closer_event', entityId: eventId, afterState: { eventType: 'interpretation_failure', priority: 'urgent', conversationId: source.conversationId, opportunityId: source.opportunityId, sourceMessageId: source.messageId, assignedToUserId: opportunity.ownerUserId, reason: input.input.reason } });
      return outcome;
    });
  }

  async recordIncomingMessage(input: IncomingWhatsappMessageDto): Promise<'created' | 'duplicate'> {
    return database.transaction(async (transaction) => {
      const eventExternalId = input.conversationType === 'group' ? `${input.externalConversationId}:${input.externalMessageId}` : input.externalMessageId;
      const [event] = await transaction.insert(inboxEvents).values({ organizationId: input.organizationId, provider: input.provider, externalEventId: eventExternalId, eventType: 'messages.upsert', payloadHash: input.payloadHash, payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: 'message', messageType: input.messageType, direction: 'inbound' }), status: 'processed', attempts: '1', processedAt: new Date() })
        .onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      const [channel] = await transaction.select({ operationMode: messagingChannels.operationMode, businessLineId: messagingChannels.businessLineId, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId }).from(messagingChannels)
        .where(and(eq(messagingChannels.id, input.channelId), eq(messagingChannels.organizationId, input.organizationId))).limit(1);
      if (!channel) throw new Error('Inbound message channel is unavailable in the active organization.');

      if (input.conversationType === 'group') {
        const lockKey = `${input.organizationId}:${input.channelId}:${input.externalConversationId}`;
        await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}), 0)`);
        let [groupConversation] = await transaction.select({ id: conversations.id, displayName: conversations.displayName }).from(conversations)
          .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.provider, input.provider), eq(conversations.channelId, input.channelId), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
        const [metadata] = await transaction.select({ displayName: evolutionGroupMetadata.displayName }).from(evolutionGroupMetadata)
          .where(and(eq(evolutionGroupMetadata.organizationId, input.organizationId), eq(evolutionGroupMetadata.channelId, input.channelId), eq(evolutionGroupMetadata.groupJid, input.externalConversationId))).limit(1);
        const incomingGroupName = readableEvolutionGroupName(input.displayName);
        const groupDisplayName = incomingGroupName ?? metadata?.displayName ?? readableEvolutionGroupName(groupConversation?.displayName) ?? input.displayName;
        if (incomingGroupName && input.providerRecipientId) {
          await transaction.insert(evolutionGroupMetadata).values({ organizationId: input.organizationId, channelId: input.channelId, groupJid: input.providerRecipientId, displayName: incomingGroupName, updatedAt: new Date() })
            .onConflictDoUpdate({ target: [evolutionGroupMetadata.organizationId, evolutionGroupMetadata.channelId, evolutionGroupMetadata.groupJid], set: { displayName: incomingGroupName, updatedAt: new Date() } });
        }
        if (!groupConversation) {
          [groupConversation] = await transaction.insert(conversations).values({
            organizationId: input.organizationId, provider: input.provider, externalConversationId: input.externalConversationId,
            channelId: input.channelId, conversationType: 'group', displayName: groupDisplayName, providerRecipientId: input.providerRecipientId,
            status: 'open', automationMode: 'paused', lastMessageAt: input.occurredAt,
          }).returning({ id: conversations.id, displayName: conversations.displayName });
        }
        const [groupMessage] = await transaction.insert(messages).values({
          organizationId: input.organizationId, conversationId: groupConversation.id, externalMessageId: input.externalMessageId,
          direction: 'inbound', actorType: 'contact', bodyText: input.bodyText,
          providerMetadata: input.evolutionMetadata ? { [input.provider]: input.evolutionMetadata } : undefined,
          deliveryState: 'received', occurredAt: input.occurredAt,
        }).onConflictDoNothing({ target: [messages.organizationId, messages.conversationId, messages.externalMessageId] }).returning({ id: messages.id });
        if (!groupMessage) return 'duplicate';
        if (input.media) await transaction.insert(messageAttachments).values({
          organizationId: input.organizationId, messageId: groupMessage.id, channelId: input.channelId, provider: input.provider,
          mediaType: input.media.mediaType, sourceMediaId: input.media.sourceMediaId, sourceCiphertext: input.media.sourceCiphertext,
          sourceIv: input.media.sourceIv, sourceAuthTag: input.media.sourceAuthTag, mimeType: input.media.mimeType,
          fileName: input.media.fileName, sizeBytes: input.media.sizeBytes, sha256: input.media.sha256,
        });
        await transaction.update(conversations).set({ status: 'open', displayName: groupDisplayName, providerRecipientId: input.providerRecipientId,
          lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${input.occurredAt}), ${input.occurredAt})`, updatedAt: new Date() })
          .where(and(eq(conversations.id, groupConversation.id), eq(conversations.organizationId, input.organizationId)));
        await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: groupConversation.id, occurredAt: input.occurredAt.toISOString() })})`);
        const memberships = await transaction.select({ userId: authMember.userId, role: authMember.role, businessLineId: businessLineMembers.businessLineId, lineStatus: businessLines.status }).from(authMember)
          .leftJoin(businessLineMembers, and(eq(businessLineMembers.memberId, authMember.id), eq(businessLineMembers.organizationId, authMember.organizationId), channel.businessLineId ? eq(businessLineMembers.businessLineId, channel.businessLineId) : sql`false`))
          .leftJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId), eq(businessLines.status, 'active')))
          .where(eq(authMember.organizationId, input.organizationId));
        const recipients = memberships.filter(({ role, businessLineId, lineStatus }) => hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES)
          || (Boolean(channel.businessLineId) && businessLineId === channel.businessLineId && lineStatus === 'active'
            && hasOrganizationRole(role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES))).map(({ userId }) => userId);
        if (recipients.length) await transaction.insert(userNotifications).values(recipients.map((recipientUserId) => ({
          organizationId: input.organizationId, recipientUserId, conversationId: groupConversation.id,
          notificationType: USER_NOTIFICATION_TYPE.inboxNewMessage, idempotencyKey: `inbox-new-message:${groupMessage.id}`,
        }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
        return 'created';
      }

      const externalRecordId = input.senderExternalId ? `${input.channelId}:${input.senderExternalId}` : null;
      const lockKey = `${input.organizationId}:${input.channelId}:${externalRecordId ?? input.senderPhone ?? input.externalMessageId}`;
      await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}), 0)`);
      const normalizedStoredPhone = sql`regexp_replace(coalesce(${people.phone}, ''), '[^0-9]', '', 'g')`;
      let [person] = externalRecordId ? await transaction.select({ id: people.id, phone: people.phone }).from(externalRecords)
        .innerJoin(people, and(eq(people.id, externalRecords.personId), eq(people.organizationId, externalRecords.organizationId)))
        .where(and(eq(externalRecords.organizationId, input.organizationId), eq(externalRecords.provider, input.provider), eq(externalRecords.recordType, META_EXTERNAL_RECORD_TYPE.businessScopedUserId), eq(externalRecords.externalId, externalRecordId))).limit(1) : [];
      if (!person && input.senderPhone) [person] = await transaction.select({ id: people.id, phone: people.phone }).from(people)
        .where(and(eq(people.organizationId, input.organizationId), sql`${normalizedStoredPhone} = ${input.senderPhone}`)).orderBy(people.createdAt, people.id).limit(1);
      if (!person) {
        const [createdPerson] = await transaction.insert(people).values({ organizationId: input.organizationId, name: input.senderName?.trim().slice(0, 160) || input.senderPhone || input.senderExternalId || input.externalMessageId, phone: input.senderPhone ? `+${input.senderPhone}` : null }).returning({ id: people.id, phone: people.phone });
        person = createdPerson;
      }
      if (!person) throw new Error('Incoming WhatsApp message could not resolve its contact.');
      if (!person.phone && input.senderPhone) {
        const [updatedPerson] = await transaction.update(people).set({ phone: `+${input.senderPhone}`, updatedAt: new Date() })
          .where(and(eq(people.id, person.id), eq(people.organizationId, input.organizationId))).returning({ id: people.id, phone: people.phone });
        person = updatedPerson ?? person;
      }
      if (externalRecordId) await transaction.insert(externalRecords).values({ organizationId: input.organizationId, provider: input.provider, recordType: META_EXTERNAL_RECORD_TYPE.businessScopedUserId, externalId: externalRecordId, personId: person.id, payloadHash: input.payloadHash })
        .onConflictDoUpdate({ target: [externalRecords.organizationId, externalRecords.provider, externalRecords.recordType, externalRecords.externalId], set: { lastSeenAt: new Date(), payloadHash: input.payloadHash } });

      const [lead] = await transaction.select({ accountId: leads.accountId, assignedToUserId: leads.assignedToUserId, opportunityId: opportunities.id }).from(leads)
        .leftJoin(opportunities, and(eq(opportunities.leadId, leads.id), eq(opportunities.organizationId, leads.organizationId)))
        .leftJoin(leadContacts, and(eq(leadContacts.leadId, leads.id), eq(leadContacts.organizationId, leads.organizationId)))
        .where(and(eq(leads.organizationId, input.organizationId), or(eq(leads.personId, person.id), eq(leadContacts.personId, person.id)))).orderBy(desc(leads.createdAt), desc(leads.id)).limit(1);

      let [conversation] = await transaction.select({ id: conversations.id, opportunityId: conversations.opportunityId, ownerUserId: conversations.ownerUserId }).from(conversations)
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.provider, input.provider), eq(conversations.externalConversationId, input.externalConversationId))).for('update').limit(1);
      if (!conversation) {
        [conversation] = await transaction.select({ id: conversations.id, opportunityId: conversations.opportunityId, ownerUserId: conversations.ownerUserId }).from(conversations)
          .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.provider, input.provider), eq(conversations.channelId, input.channelId), eq(conversations.personId, person.id), inArray(conversations.status, INBOX_ACTIVE_CONVERSATION_STATUSES)))
          .orderBy(desc(conversations.lastMessageAt), desc(conversations.createdAt)).for('update').limit(1);
      }
      let conversationId = conversation?.id;
      let opportunityId = conversation?.opportunityId ?? lead?.opportunityId ?? null;
      let notificationRecipientUserId = conversation?.ownerUserId ?? lead?.assignedToUserId ?? null;
      if (!conversationId) {
        const outboundMode = channel.operationMode === 'outbound';
        const selectedProfileId = outboundMode ? channel.outboundAssistantProfileId : channel.inboundAssistantProfileId;
        const [profile] = selectedProfileId ? await transaction.select({ enabled: assistantProfiles.enabled }).from(assistantProfiles)
          .where(and(eq(assistantProfiles.id, selectedProfileId), eq(assistantProfiles.organizationId, input.organizationId), eq(assistantProfiles.businessLineId, channel.businessLineId ?? ''))).limit(1) : [];
        const [lineAgent] = !selectedProfileId && !outboundMode && channel.businessLineId ? await transaction.select({ enabled: agentSettings.enabled }).from(agentSettings).where(and(eq(agentSettings.organizationId, input.organizationId), eq(agentSettings.businessLineId, channel.businessLineId), eq(agentSettings.agentKey, 'assistant'))).limit(1) : [];
        const [globalAgent] = selectedProfileId || lineAgent || outboundMode ? [] : await transaction.select({ enabled: agentSettings.enabled }).from(agentSettings).where(and(eq(agentSettings.organizationId, input.organizationId), isNull(agentSettings.businessLineId), eq(agentSettings.agentKey, 'assistant'))).limit(1);
        const automated = selectedProfileId ? profile?.enabled === true : (lineAgent ?? globalAgent)?.enabled === true;
        const [createdConversation] = await transaction.insert(conversations).values({ organizationId: input.organizationId, provider: input.provider, externalConversationId: input.externalConversationId, channelId: input.channelId, accountId: lead?.accountId ?? null, personId: person.id, opportunityId: lead?.opportunityId ?? null, status: 'open', ownerUserId: null, automationMode: automated ? 'assistant' : 'paused', lastMessageAt: input.occurredAt }).returning({ id: conversations.id, ownerUserId: conversations.ownerUserId });
        conversationId = createdConversation.id;
        notificationRecipientUserId = createdConversation.ownerUserId ?? lead?.assignedToUserId ?? null;
        opportunityId = lead?.opportunityId ?? null;
      }

      const [message] = await transaction.insert(messages).values({ organizationId: input.organizationId, conversationId, externalMessageId: input.externalMessageId, direction: 'inbound', actorType: 'contact', bodyText: input.bodyText, providerMetadata: input.evolutionMetadata ? { [input.provider]: input.evolutionMetadata } : undefined, deliveryState: 'received', occurredAt: input.occurredAt })
        .onConflictDoNothing({ target: [messages.organizationId, messages.conversationId, messages.externalMessageId] }).returning({ id: messages.id });
      if (message) {
        if (input.media) await transaction.insert(messageAttachments).values({
          organizationId: input.organizationId,
          messageId: message.id,
          channelId: input.channelId,
          provider: input.provider,
          mediaType: input.media.mediaType,
          sourceMediaId: input.media.sourceMediaId,
          sourceCiphertext: input.media.sourceCiphertext,
          sourceIv: input.media.sourceIv,
          sourceAuthTag: input.media.sourceAuthTag,
          mimeType: input.media.mimeType,
          fileName: input.media.fileName,
          sizeBytes: input.media.sizeBytes,
          sha256: input.media.sha256,
        });
        await transaction.update(conversations).set({ status: 'open', ...(channel.operationMode === 'outbound' && !conversation?.ownerUserId ? { automationMode: 'paused' as const } : {}), lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${input.occurredAt}), ${input.occurredAt})`, updatedAt: new Date() })
          .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, input.organizationId)));
        await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId, occurredAt: input.occurredAt.toISOString() })})`);
        await transaction.insert(outboxEvents).values({
          organizationId: input.organizationId,
          eventType: 'agent.inbound_message_received',
          aggregateType: 'conversation',
          aggregateId: conversationId,
          idempotencyKey: `agent-inbound:${message.id}`,
          availableAt: new Date(Date.now() + 5000),
          payload: {
            organizationId: input.organizationId,
            channelId: input.channelId,
            conversationId,
            messageId: message.id,
            provider: input.provider,
            externalConversationId: input.externalConversationId,
            externalMessageId: input.externalMessageId,
            messageType: input.messageType,
            occurredAt: input.occurredAt.toISOString(),
          },
        }).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
        if (opportunityId) {
          const [opportunity] = await transaction.select({ ownerUserId: opportunities.ownerUserId, stage: opportunities.stage }).from(opportunities)
            .where(and(eq(opportunities.id, opportunityId), eq(opportunities.organizationId, input.organizationId))).limit(1);
          const [acceptedHandoff] = await transaction.select({ id: handoffs.id }).from(handoffs)
            .innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
            .where(and(eq(handoffs.organizationId, input.organizationId), eq(handoffs.opportunityId, opportunityId), eq(handoffs.status, 'accepted'))).limit(1);
          const activeOpportunity = Boolean(opportunity?.ownerUserId && !['won', 'lost'].includes(opportunity.stage));
          if (!notificationRecipientUserId && activeOpportunity) notificationRecipientUserId = opportunity?.ownerUserId ?? null;
          let closerMembership = false;
          if (opportunity?.ownerUserId) {
            const [membership] = await transaction.select({ id: authMember.id }).from(authMember)
              .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, opportunity.ownerUserId), sql`string_to_array(replace(${authMember.role}, ' ', ''), ',') @> ARRAY[${ORGANIZATION_CLOSER_ROLES[0]}]::text[]`)).limit(1);
            closerMembership = Boolean(membership);
          }
          const isCloserOwned = activeOpportunity && closerMembership;
          const hasAcceptedHandoff = Boolean(acceptedHandoff && activeOpportunity);
          const eventType = input.closerSignal === 'human_requested' && (hasAcceptedHandoff || isCloserOwned) ? 'human_requested'
            : input.closerSignal === 'buying_intent' && (hasAcceptedHandoff || isCloserOwned) ? 'buying_intent'
              : input.closerSignal === 'question' && (hasAcceptedHandoff || isCloserOwned) ? 'closer_question'
              : hasAcceptedHandoff ? 'lead_replied_after_handoff' : null;
          const assignedToUserId = activeOpportunity ? opportunity?.ownerUserId : null;
          if (eventType && assignedToUserId) {
            const priority = eventType === 'human_requested' ? 'urgent' : 'high';
            const summary = eventType === 'human_requested' ? 'The lead explicitly asked to speak with a person.' : eventType === 'buying_intent' ? 'The lead showed concrete intent to move forward.' : eventType === 'closer_question' ? 'The lead asked a question while the closer owns the opportunity.' : 'The lead replied after the handoff was accepted.';
            const [slaPolicy] = await transaction.select({ targetMinutes: closerEventSlaPolicies.targetMinutes, escalateToManagers: closerEventSlaPolicies.escalateToManagers }).from(closerEventSlaPolicies)
              .where(and(eq(closerEventSlaPolicies.organizationId, input.organizationId), eq(closerEventSlaPolicies.eventType, eventType))).limit(1);
            const dueAt = slaPolicy ? new Date(input.occurredAt.getTime() + slaPolicy.targetMinutes * 60_000) : null;
            const [closerEvent] = await transaction.insert(closerEvents).values({ organizationId: input.organizationId, eventType, priority, status: 'new', idempotencyKey: `lead-reply:${message.id}`, conversationId, opportunityId, sourceMessageId: message.id, assignedToUserId, summary, evidence: input.bodyText, occurredAt: input.occurredAt, dueAt, slaEscalateToManagers: slaPolicy?.escalateToManagers ?? false })
              .onConflictDoNothing({ target: [closerEvents.organizationId, closerEvents.idempotencyKey] }).returning({ id: closerEvents.id });
            if (closerEvent) await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorType: 'system', action: 'closer_event.created', entityType: 'closer_event', entityId: closerEvent.id, afterState: { eventType, priority, conversationId, opportunityId, sourceMessageId: message.id, assignedToUserId } });
          }
        }
        const memberships = await transaction.select({ userId: authMember.userId, role: authMember.role, businessLineId: businessLineMembers.businessLineId, lineStatus: businessLines.status }).from(authMember)
          .leftJoin(businessLineMembers, and(eq(businessLineMembers.memberId, authMember.id), eq(businessLineMembers.organizationId, authMember.organizationId), channel.businessLineId ? eq(businessLineMembers.businessLineId, channel.businessLineId) : sql`false`))
          .leftJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId), eq(businessLines.status, 'active')))
          .where(eq(authMember.organizationId, input.organizationId));
        const eligibleRecipients = memberships.filter(({ role, businessLineId, lineStatus }) => hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES)
          || (Boolean(channel.businessLineId) && businessLineId === channel.businessLineId && lineStatus === 'active'
            && hasOrganizationRole(role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES)));
        const assignedRecipient = notificationRecipientUserId ? eligibleRecipients.find(({ userId }) => userId === notificationRecipientUserId) : undefined;
        const notificationRecipients = assignedRecipient ? [assignedRecipient.userId] : eligibleRecipients.map(({ userId }) => userId);
        if (notificationRecipients.length) await transaction.insert(userNotifications).values(notificationRecipients.map((recipientUserId) => ({
            organizationId: input.organizationId,
            recipientUserId,
            conversationId,
            notificationType: USER_NOTIFICATION_TYPE.inboxNewMessage,
            idempotencyKey: `inbox-new-message:${message.id}`,
          }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      }
      return message ? 'created' : 'duplicate';
    });
  }

  async applyEvolutionMessageMutation(input: EvolutionMessageMutationDto): Promise<'updated' | 'duplicate' | 'unmatched' | 'unchanged'> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction.insert(inboxEvents).values({
        organizationId: input.organizationId,
        provider: 'evolution',
        externalEventId: input.externalEventId,
        eventType: input.eventType,
        payloadHash: input.payloadHash,
        payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: 'message', externalMessageId: input.externalMessageId }),
        status: 'processed',
        attempts: '1',
        processedAt: new Date(),
      }).onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, isDeleted: messages.isDeleted })
        .from(messages)
        .innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.externalMessageId, input.externalMessageId), eq(conversations.provider, 'evolution'), eq(conversations.channelId, input.channelId)))
        .for('update').limit(1);
      if (!message) {
        if (input.eventType === 'messages.delete') await transaction.update(inboxEvents).set({ eventType: 'messages.delete.unmatched' })
          .where(and(eq(inboxEvents.id, event.id), eq(inboxEvents.organizationId, input.organizationId)));
        return 'unmatched';
      }
      if (input.eventType === 'messages.delete') {
        if (message.isDeleted) return 'unchanged';
        await transaction.update(messages).set({ isDeleted: true, bodyText: null, transcriptText: null })
          .where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      } else {
        if (!input.bodyText || message.isDeleted) return 'unchanged';
        await transaction.update(messages).set({ bodyText: input.bodyText })
          .where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      }
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: message.conversationId, occurredAt: new Date().toISOString() })})`);
      return 'updated';
    });
  }

  async recordMessageStatus(input: WhatsappMessageStatusDto): Promise<'updated' | 'duplicate' | 'unmatched' | 'unchanged'> {
    return database.transaction(async (transaction) => {
      const [message] = await transaction.select({ id: messages.id, conversationId: messages.conversationId, deliveryState: messages.deliveryState, ownerUserId: conversations.ownerUserId, businessLineId: messagingChannels.businessLineId })
        .from(messages).innerJoin(conversations, and(eq(conversations.id, messages.conversationId), eq(conversations.organizationId, messages.organizationId)))
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .where(and(eq(messages.organizationId, input.organizationId), eq(messages.externalMessageId, input.externalMessageId), eq(messages.direction, 'outbound'), eq(conversations.provider, input.provider), eq(conversations.channelId, input.channelId)))
        .for('update').limit(1);
      if (!message) return 'unmatched';

      const [event] = await transaction.insert(inboxEvents).values({ organizationId: input.organizationId, provider: input.provider, externalEventId: input.externalEventId, eventType: 'messages.status', payloadHash: input.payloadHash, payloadRedacted: withRequestCorrelation({ channelId: input.channelId, eventFamily: PROVIDER_EVENT_FAMILY.message, messageId: message.id, deliveryState: input.deliveryState }), status: 'processed', attempts: '1', processedAt: new Date() })
        .onConflictDoNothing({ target: [inboxEvents.organizationId, inboxEvents.provider, inboxEvents.externalEventId] }).returning({ id: inboxEvents.id });
      if (!event) return 'duplicate';

      return this.applyMessageStatus(transaction, input, message);
    });
  }

  private async applyMessageStatus(transaction: WebhooksTransaction, input: WhatsappMessageStatusDto, message: OutboundMessageStatusTarget): Promise<'updated' | 'unchanged'> {
      const next = this.nextDeliveryState(message.deliveryState, input.deliveryState);
      if (!next) return 'unchanged';
      await transaction.update(messages).set({ deliveryState: next })
        .where(and(eq(messages.id, message.id), eq(messages.organizationId, input.organizationId)));
      if (next === 'failed') {
        const members = await transaction.select({ userId: authMember.userId, role: authMember.role, businessLineId: businessLineMembers.businessLineId, lineStatus: businessLines.status }).from(authMember)
          .leftJoin(businessLineMembers, and(eq(businessLineMembers.memberId, authMember.id), eq(businessLineMembers.organizationId, authMember.organizationId), message.businessLineId ? eq(businessLineMembers.businessLineId, message.businessLineId) : sql`false`))
          .leftJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId), eq(businessLines.status, 'active')))
          .where(eq(authMember.organizationId, input.organizationId));
        const eligibleRecipients = members.filter(({ role, businessLineId, lineStatus }) => hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES)
          || (Boolean(message.businessLineId) && businessLineId === message.businessLineId && lineStatus === 'active'
            && hasOrganizationRole(role, ORGANIZATION_CONVERSATION_ASSIGNEE_ROLES)));
        const assignedRecipient = message.ownerUserId ? eligibleRecipients.find(({ userId }) => userId === message.ownerUserId) : undefined;
        const recipientUserIds = assignedRecipient ? [assignedRecipient.userId] : eligibleRecipients.map(({ userId }) => userId);
        if (recipientUserIds.length) await transaction.insert(userNotifications).values(recipientUserIds.map((recipientUserId) => ({
          organizationId: input.organizationId,
          recipientUserId,
          conversationId: message.conversationId,
          notificationType: USER_NOTIFICATION_TYPE.messageDeliveryFailed,
          idempotencyKey: `message-delivery-failed:${message.id}:${recipientUserId}`,
        }))).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      }
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: message.conversationId, occurredAt: input.occurredAt.toISOString() })})`);
      return 'updated';
  }

  private nextDeliveryState(current: string, incoming: 'accepted' | 'delivered' | 'read' | 'failed'): 'accepted' | 'delivered' | 'read' | 'failed' | null {
    if (current === incoming || current === 'read' || current === 'failed') return null;
    if (incoming === 'failed') return current === 'requested' || current === 'accepted' || current === 'unknown' ? 'failed' : null;
    const rank: Record<string, number> = { requested: 0, unknown: 0, accepted: 1, delivered: 2, read: 3 };
    return (rank[incoming] ?? -1) > (rank[current] ?? -1) ? incoming : null;
  }
}
