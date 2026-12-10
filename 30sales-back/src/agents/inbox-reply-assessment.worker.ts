import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../db';
import { conversations, inboxReplyAssessments, messageAttachments, messages, outboxEvents } from '../db/schema';
import { env } from '../config/env';
import { AssistantLanguageModelService, AssistantRuntimeModelError } from './assistant-language-model.service';
import type { AssistantRuntimeMessageDto } from './assistant-runtime.dto';
import { ASSISTANT_PRICING_VERSION, estimateAssistantTokenCostUsd } from './assistant-runtime.constants';
import { NotificationsRepository } from '../notifications/notifications.repository';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { INBOX_REPLY_ASSESSMENT_EVENT, INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY, INBOX_REPLY_ASSESSMENT_MODEL, INBOX_REPLY_ASSESSMENT_OPAQUE_ATTACHMENT_ERROR, INBOX_REPLY_ASSESSMENT_OUTCOME, INBOX_REPLY_ASSESSMENT_QUOTA_ERROR, INBOX_REPLY_ASSESSMENT_QUOTA_RETRY_DELAY_MINUTES, INBOX_REPLY_ASSESSMENT_RULESET_VERSION } from '../inbox/inbox-reply-assessment.constants';

const maximumHistoryMessages = 30;
const maximumHistoryCharacters = 9000;
const backfillBatchSize = 25;
const replyAssessmentModelKey = `${INBOX_REPLY_ASSESSMENT_MODEL}:${INBOX_REPLY_ASSESSMENT_RULESET_VERSION}`;
const replyAssessmentPayloadSchema = z.object({ conversationId: z.string().uuid(), inboundMessageId: z.string().uuid() }).strict();

type ReplyAssessmentEvent = { id: string; organizationId: string; aggregateId: string; payload: unknown; attempts: number };

@Injectable()
export class InboxReplyAssessmentWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboxReplyAssessmentWorker.name);
  private timer: NodeJS.Timeout | null = null;
  private backfillTimer: NodeJS.Timeout | null = null;
  private processing = false;
  private backfilling = false;

  constructor(private readonly model: AssistantLanguageModelService, private readonly notifications: NotificationsRepository) {}

  onModuleInit(): void {
    if (!env.ANTHROPIC_API_KEY) {
      this.logger.warn('Inbox reply assessment is inactive because ANTHROPIC_API_KEY is not configured. Pending conversations remain highlighted.');
      return;
    }
    this.timer = setInterval(() => { void this.processNext().catch((error: unknown) => this.logUnexpectedFailure('poll', error)); }, 1500);
    this.timer.unref();
    this.backfillTimer = setInterval(() => { void this.enqueueExistingCandidates().catch((error: unknown) => this.logUnexpectedFailure('backfill', error)); }, 60_000);
    this.backfillTimer.unref();
    void this.enqueueExistingCandidates().catch((error: unknown) => this.logUnexpectedFailure('backfill', error));
    void this.processNext().catch((error: unknown) => this.logUnexpectedFailure('poll', error));
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.backfillTimer) clearInterval(this.backfillTimer);
  }

  private async processNext(): Promise<void> {
    if (this.processing || !env.ANTHROPIC_API_KEY) return;
    this.processing = true;
    let event: ReplyAssessmentEvent | null = null;
    try {
      event = await this.claimNext();
      if (!event) return;
      const context = await this.loadContext(event);
      if (!context) {
        await this.markAssessmentStale(event);
        await this.completeEvent(event);
        return;
      }
      const result = await this.model.classifyReplyWait(context.messages, context.historyComplete);
      const outcome = result.result.outcome === INBOX_REPLY_ASSESSMENT_OUTCOME.resolved && result.result.confidence === 'high' && context.historyComplete
        ? INBOX_REPLY_ASSESSMENT_OUTCOME.resolved
        : result.result.outcome === INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply ? INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply : INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain;
      await this.saveOutcome({ event, inboundMessageId: context.inboundMessageId, outcome, confidence: result.result.confidence, opaqueInboundMessageIds: context.opaqueInboundMessageIds });
      await this.completeEvent(event);
      this.logger.log(JSON.stringify({ event: 'inbox_reply_assessment', outcome, organizationId: event.organizationId, conversationId: event.aggregateId, messageId: context.inboundMessageId, provider: 'anthropic', model: INBOX_REPLY_ASSESSMENT_MODEL, confidence: result.result.confidence, historyComplete: context.historyComplete, contextTurnCount: context.messages.length, contextCharacters: context.messages.reduce((total, message) => total + message.content.length, 0), opaqueInboundAttachmentCount: context.opaqueInboundAttachmentCount, usageInputTokens: result.usageInputTokens, usageOutputTokens: result.usageOutputTokens, estimatedCostUsd: result.usageInputTokens === null || result.usageOutputTokens === null ? null : estimateAssistantTokenCostUsd(INBOX_REPLY_ASSESSMENT_MODEL, result.usageInputTokens, result.usageOutputTokens), pricingVersion: ASSISTANT_PRICING_VERSION, latencyMs: result.latencyMs }));
    } catch (error) {
      if (!event) {
        this.logger.warn(JSON.stringify({ event: 'inbox_reply_assessment', outcome: 'polling_failed', ...safeErrorDiagnostics(error) }));
        return;
      }
      const failedEvent = event;
      const retryable = error instanceof AssistantRuntimeModelError ? error.retryable : true;
      const quotaExhausted = error instanceof AssistantRuntimeModelError && error.diagnostics?.providerErrorCategory === 'quota';
      const errorCode = quotaExhausted ? INBOX_REPLY_ASSESSMENT_QUOTA_ERROR : error instanceof AssistantRuntimeModelError ? error.code : 'INBOX_REPLY_ASSESSMENT_FAILED';
      if (quotaExhausted) {
        try {
          await this.notifications.notifyAssistantProviderQuotaExhausted({ organizationId: failedEvent.organizationId, conversationId: failedEvent.aggregateId, provider: 'anthropic' });
        } catch (notificationError) {
          this.logUnexpectedFailure('quota_notification', notificationError);
        }
      }
      const terminal = !retryable || failedEvent.attempts >= 5;
      const delaySeconds = Math.min(300, failedEvent.attempts * failedEvent.attempts * 10);
      const eventPayload = replyAssessmentPayloadSchema.safeParse(failedEvent.payload);
      await database.transaction(async (transaction) => {
        await transaction.update(outboxEvents).set({ status: terminal ? 'failed' : 'pending', availableAt: sql`now() + (${terminal ? 0 : delaySeconds} * interval '1 second')`, lastErrorCode: errorCode })
          .where(and(eq(outboxEvents.id, failedEvent.id), eq(outboxEvents.organizationId, failedEvent.organizationId), eq(outboxEvents.status, 'pending')));
        if (terminal && eventPayload.success) await transaction.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.failed, errorCode, updatedAt: new Date() })
          .where(and(eq(inboxReplyAssessments.organizationId, failedEvent.organizationId), eq(inboxReplyAssessments.conversationId, eventPayload.data.conversationId), eq(inboxReplyAssessments.inboundMessageId, eventPayload.data.inboundMessageId), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.pending)));
      });
      this.logger.warn(JSON.stringify({ event: 'inbox_reply_assessment', outcome: terminal ? 'failed' : 'retry_scheduled', organizationId: failedEvent.organizationId, conversationId: failedEvent.aggregateId, attempt: failedEvent.attempts, errorCode }));
    } finally {
      this.processing = false;
    }
  }

  private async claimNext(): Promise<ReplyAssessmentEvent | null> {
    return database.transaction(async (transaction) => {
      const [candidate] = await transaction.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, aggregateId: outboxEvents.aggregateId, payload: outboxEvents.payload, attempts: sql<number>`${outboxEvents.attempts}::int` })
        .from(outboxEvents).where(and(eq(outboxEvents.eventType, INBOX_REPLY_ASSESSMENT_EVENT), eq(outboxEvents.status, 'pending'), sql`${outboxEvents.availableAt} <= now()`))
        .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id)).for('update', { skipLocked: true }).limit(1);
      if (!candidate) return null;
      const [claimed] = await transaction.update(outboxEvents).set({ availableAt: sql`now() + interval '90 seconds'`, attempts: sql`${outboxEvents.attempts} + 1` })
        .where(and(eq(outboxEvents.id, candidate.id), eq(outboxEvents.organizationId, candidate.organizationId), eq(outboxEvents.status, 'pending')))
        .returning({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, aggregateId: outboxEvents.aggregateId, payload: outboxEvents.payload, attempts: sql<number>`${outboxEvents.attempts}::int` });
      return claimed ?? null;
    });
  }

  private async enqueueExistingCandidates(): Promise<void> {
    if (!env.ANTHROPIC_API_KEY || this.backfilling) return;
    this.backfilling = true;
    try {
      const latestWaitingMessageId = sql<string | null>`(
        select inbound.id from messages inbound
        where inbound.organization_id = ${conversations.organizationId}
          and inbound.conversation_id = ${conversations.id}
          and inbound.direction = 'inbound'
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
      const candidates = await database.select({ organizationId: conversations.organizationId, conversationId: conversations.id, inboundMessageId: latestWaitingMessageId, assessmentOutcome: inboxReplyAssessments.outcome, assessmentModelKey: inboxReplyAssessments.modelKey, assessmentErrorCode: inboxReplyAssessments.errorCode, assessmentUpdatedAt: inboxReplyAssessments.updatedAt })
        .from(conversations)
        .leftJoin(inboxReplyAssessments, and(eq(inboxReplyAssessments.organizationId, conversations.organizationId), eq(inboxReplyAssessments.conversationId, conversations.id), eq(inboxReplyAssessments.inboundMessageId, latestWaitingMessageId)))
        .where(and(
          eq(conversations.conversationType, 'direct'),
          eq(conversations.automationMode, 'human'),
          inArray(conversations.status, ['open', 'pending']),
          sql`${latestWaitingMessageId} is not null`,
          sql`(${inboxReplyAssessments.inboundMessageId} is null or (${inboxReplyAssessments.outcome} = 'failed' and ${inboxReplyAssessments.errorCode} = ${INBOX_REPLY_ASSESSMENT_QUOTA_ERROR} and ${inboxReplyAssessments.updatedAt} <= now() - (${INBOX_REPLY_ASSESSMENT_QUOTA_RETRY_DELAY_MINUTES} * interval '1 minute')) or (${inboxReplyAssessments.outcome} in ('needs_reply', 'uncertain') and ${inboxReplyAssessments.modelKey} is distinct from ${replyAssessmentModelKey} and ${inboxReplyAssessments.modelKey} is distinct from ${INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY}))`,
        ))
        .orderBy(asc(conversations.updatedAt), asc(conversations.id)).limit(backfillBatchSize);
      for (const candidate of candidates) {
        const inboundMessageId = candidate.inboundMessageId;
        if (!inboundMessageId) continue;
        await database.transaction(async (transaction) => {
          if (candidate.assessmentOutcome === INBOX_REPLY_ASSESSMENT_OUTCOME.failed && candidate.assessmentErrorCode === INBOX_REPLY_ASSESSMENT_QUOTA_ERROR) {
            const [lockedAssessment] = await transaction.select({ inboundMessageId: inboxReplyAssessments.inboundMessageId }).from(inboxReplyAssessments)
              .where(and(eq(inboxReplyAssessments.organizationId, candidate.organizationId), eq(inboxReplyAssessments.conversationId, candidate.conversationId), eq(inboxReplyAssessments.inboundMessageId, inboundMessageId), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.failed), eq(inboxReplyAssessments.errorCode, INBOX_REPLY_ASSESSMENT_QUOTA_ERROR), sql`${inboxReplyAssessments.updatedAt} <= now() - (${INBOX_REPLY_ASSESSMENT_QUOTA_RETRY_DELAY_MINUTES} * interval '1 minute')`))
              .for('update', { skipLocked: true }).limit(1);
            if (!lockedAssessment) return;
            const [resetEvent] = await transaction.update(outboxEvents).set({ status: 'pending', attempts: '0', availableAt: new Date(), publishedAt: null, lastErrorCode: null })
              .where(and(eq(outboxEvents.organizationId, candidate.organizationId), eq(outboxEvents.eventType, INBOX_REPLY_ASSESSMENT_EVENT), inArray(outboxEvents.idempotencyKey, [`inbox-reply-assessment:${inboundMessageId}`, `inbox-reply-assessment:${INBOX_REPLY_ASSESSMENT_RULESET_VERSION}:${inboundMessageId}`]), eq(outboxEvents.status, 'failed')))
              .returning({ id: outboxEvents.id });
            if (!resetEvent) return;
            await transaction.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.pending, errorCode: null, confidence: null, modelKey: null, updatedAt: new Date() })
              .where(and(eq(inboxReplyAssessments.organizationId, candidate.organizationId), eq(inboxReplyAssessments.inboundMessageId, inboundMessageId), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.failed)));
            return;
          }
          if (candidate.assessmentOutcome === INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply || candidate.assessmentOutcome === INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain) {
            const [lockedAssessment] = await transaction.select({ inboundMessageId: inboxReplyAssessments.inboundMessageId }).from(inboxReplyAssessments)
              .where(and(eq(inboxReplyAssessments.organizationId, candidate.organizationId), eq(inboxReplyAssessments.conversationId, candidate.conversationId), eq(inboxReplyAssessments.inboundMessageId, inboundMessageId), inArray(inboxReplyAssessments.outcome, [INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply, INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain]), sql`${inboxReplyAssessments.modelKey} is distinct from ${replyAssessmentModelKey}`))
              .for('update', { skipLocked: true }).limit(1);
            if (!lockedAssessment) return;
            await transaction.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.pending, errorCode: null, confidence: null, modelKey: null, updatedAt: new Date() })
              .where(and(eq(inboxReplyAssessments.organizationId, candidate.organizationId), eq(inboxReplyAssessments.inboundMessageId, inboundMessageId), inArray(inboxReplyAssessments.outcome, [INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply, INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain])));
          } else {
            await transaction.insert(inboxReplyAssessments).values({ organizationId: candidate.organizationId, conversationId: candidate.conversationId, inboundMessageId, outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.pending })
              .onConflictDoNothing({ target: [inboxReplyAssessments.organizationId, inboxReplyAssessments.inboundMessageId] });
          }
          await transaction.insert(outboxEvents).values({ organizationId: candidate.organizationId, eventType: INBOX_REPLY_ASSESSMENT_EVENT, aggregateType: 'conversation', aggregateId: candidate.conversationId, idempotencyKey: `inbox-reply-assessment:${INBOX_REPLY_ASSESSMENT_RULESET_VERSION}:${inboundMessageId}`, availableAt: new Date(), payload: { conversationId: candidate.conversationId, inboundMessageId } })
            .onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
        });
      }
    } finally {
      this.backfilling = false;
    }
  }

  private async loadContext(event: ReplyAssessmentEvent): Promise<{ inboundMessageId: string; messages: AssistantRuntimeMessageDto[]; historyComplete: boolean; opaqueInboundAttachmentCount: number; opaqueInboundMessageIds: string[] } | null> {
    const payload = replyAssessmentPayloadSchema.safeParse(event.payload);
    if (!payload.success || payload.data.conversationId !== event.aggregateId) return null;
    const { inboundMessageId, conversationId } = payload.data;
    const [conversation] = await database.select({ id: conversations.id, automationMode: conversations.automationMode, status: conversations.status, conversationType: conversations.conversationType, assessmentMessageId: inboxReplyAssessments.inboundMessageId })
      .from(conversations).innerJoin(inboxReplyAssessments, and(eq(inboxReplyAssessments.conversationId, conversations.id), eq(inboxReplyAssessments.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, event.organizationId), eq(inboxReplyAssessments.inboundMessageId, inboundMessageId), eq(inboxReplyAssessments.outcome, 'pending'))).limit(1);
    if (!conversation || conversation.automationMode !== 'human' || !['open', 'pending'].includes(conversation.status) || conversation.conversationType !== 'direct') return null;
    const [latestInbound] = await database.select({ id: messages.id }).from(messages).where(and(eq(messages.organizationId, event.organizationId), eq(messages.conversationId, conversationId), eq(messages.direction, 'inbound'))).orderBy(desc(messages.occurredAt), desc(messages.id)).limit(1);
    if (latestInbound?.id !== inboundMessageId) return null;
    const history = await database.select({ id: messages.id, direction: messages.direction, bodyText: messages.bodyText, transcriptText: messages.transcriptText, reactionEmoji: sql<string | null>`${messages.providerMetadata}->'evolution'->'reaction'->>'emoji'` })
      .from(messages).where(and(eq(messages.organizationId, event.organizationId), eq(messages.conversationId, conversationId), inArray(messages.direction, ['inbound', 'outbound']), eq(messages.isDeleted, false)))
      .orderBy(desc(messages.occurredAt), desc(messages.id)).limit(maximumHistoryMessages + 1);
    let historyComplete = history.length <= maximumHistoryMessages;
    const chronological = history.slice(0, maximumHistoryMessages).reverse();
    const inboundHistoryIds = chronological.filter((message) => message.direction === 'inbound').map((message) => message.id);
    const opaqueInboundAttachments = inboundHistoryIds.length
      ? await database.select({ messageId: messageAttachments.messageId }).from(messageAttachments)
        .innerJoin(messages, and(eq(messages.id, messageAttachments.messageId), eq(messages.organizationId, messageAttachments.organizationId)))
        .where(and(eq(messageAttachments.organizationId, event.organizationId), inArray(messageAttachments.messageId, inboundHistoryIds), sql`(${messages.transcriptText} is null or btrim(${messages.transcriptText}) = '')`))
      : [];
    if (opaqueInboundAttachments.length > 0) historyComplete = false;
    const opaqueAttachmentsByMessage = new Map<string, number>();
    for (const attachment of opaqueInboundAttachments) opaqueAttachmentsByMessage.set(attachment.messageId, (opaqueAttachmentsByMessage.get(attachment.messageId) ?? 0) + 1);
    let remainingCharacters = maximumHistoryCharacters;
    const messagesForModel: AssistantRuntimeMessageDto[] = [];
    for (const message of chronological) {
      const attachmentCount = opaqueAttachmentsByMessage.get(message.id) ?? 0;
      const rawBody = [message.bodyText, message.transcriptText, message.reactionEmoji ? `[reaction: ${message.reactionEmoji}]` : null, attachmentCount ? `[${attachmentCount} inbound attachment(s); content unavailable]` : null].filter(Boolean).join('\n');
      const messageLimit = Math.min(1800, remainingCharacters);
      if (rawBody.length > messageLimit) historyComplete = false;
      const body = rawBody.slice(-messageLimit);
      if (!body || remainingCharacters <= 0) { if (rawBody) historyComplete = false; continue; }
      remainingCharacters -= body.length;
      const role = message.direction === 'outbound' ? 'assistant' : 'user';
      const previous = messagesForModel.at(-1);
      if (previous?.role === role) previous.content += `\n\n${body}`;
      else messagesForModel.push({ role, content: body });
    }
    if (!messagesForModel.length) return null;
    return { inboundMessageId, messages: messagesForModel, historyComplete, opaqueInboundAttachmentCount: opaqueInboundAttachments.length, opaqueInboundMessageIds: [...opaqueAttachmentsByMessage.keys()] };
  }

  private async saveOutcome(input: { event: ReplyAssessmentEvent; inboundMessageId: string; outcome: string; confidence: string; opaqueInboundMessageIds: string[] }): Promise<void> {
    const saveResult = await database.transaction(async (transaction) => {
      if (input.opaqueInboundMessageIds.length) {
        const lockedMessages = await transaction.select({ transcriptText: messages.transcriptText }).from(messages)
          .where(and(eq(messages.organizationId, input.event.organizationId), eq(messages.conversationId, input.event.aggregateId), inArray(messages.id, input.opaqueInboundMessageIds))).for('update');
        const hasNewTranscript = lockedMessages.some((message) => Boolean(message.transcriptText?.trim()));
        if (hasNewTranscript) {
          await transaction.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.pending, confidence: null, modelKey: null, errorCode: null, updatedAt: new Date() })
            .where(and(eq(inboxReplyAssessments.organizationId, input.event.organizationId), eq(inboxReplyAssessments.conversationId, input.event.aggregateId), eq(inboxReplyAssessments.inboundMessageId, input.inboundMessageId), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.pending)));
          await transaction.insert(outboxEvents).values({ organizationId: input.event.organizationId, eventType: INBOX_REPLY_ASSESSMENT_EVENT, aggregateType: 'conversation', aggregateId: input.event.aggregateId, idempotencyKey: `inbox-reply-assessment:${INBOX_REPLY_ASSESSMENT_RULESET_VERSION}:${input.inboundMessageId}:transcript`, availableAt: new Date(), payload: { conversationId: input.event.aggregateId, inboundMessageId: input.inboundMessageId } }).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
          return 'transcript_changed' as const;
        }
      }
      const [saved] = await transaction.update(inboxReplyAssessments).set({ outcome: input.outcome, confidence: input.confidence, modelKey: replyAssessmentModelKey, errorCode: input.outcome === INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain && input.opaqueInboundMessageIds.length ? INBOX_REPLY_ASSESSMENT_OPAQUE_ATTACHMENT_ERROR : null, updatedAt: new Date() })
      .where(and(
        eq(inboxReplyAssessments.organizationId, input.event.organizationId),
        eq(inboxReplyAssessments.conversationId, input.event.aggregateId),
        eq(inboxReplyAssessments.inboundMessageId, input.inboundMessageId),
        eq(inboxReplyAssessments.outcome, 'pending'),
        sql`exists (
          select 1 from conversations current_conversation
          where current_conversation.id = ${inboxReplyAssessments.conversationId}
            and current_conversation.organization_id = ${inboxReplyAssessments.organizationId}
            and current_conversation.automation_mode = 'human'
            and current_conversation.status in ('open', 'pending')
            and exists (
              select 1 from messages current_inbound
              where current_inbound.id = ${inboxReplyAssessments.inboundMessageId}
                and current_inbound.organization_id = ${inboxReplyAssessments.organizationId}
                and current_inbound.conversation_id = ${inboxReplyAssessments.conversationId}
                and current_inbound.direction = 'inbound'
                and not exists (
                  select 1 from messages newer_inbound
                  where newer_inbound.organization_id = current_inbound.organization_id
                    and newer_inbound.conversation_id = current_inbound.conversation_id
                    and newer_inbound.direction = 'inbound'
                    and (newer_inbound.occurred_at > current_inbound.occurred_at or (newer_inbound.occurred_at = current_inbound.occurred_at and newer_inbound.id > current_inbound.id))
                )
            )
        )`,
      ))
      .returning({ id: inboxReplyAssessments.inboundMessageId });
      return saved ? 'saved' as const : 'stale' as const;
    });
    if (saveResult === 'stale') {
      await this.markAssessmentStale(input.event);
      return;
    }
    if (saveResult === 'transcript_changed') return;
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.event.organizationId, conversationId: input.event.aggregateId, occurredAt: new Date().toISOString() })})`);
  }

  private async markAssessmentStale(event: ReplyAssessmentEvent): Promise<void> {
    const payload = replyAssessmentPayloadSchema.safeParse(event.payload);
    if (!payload.success || payload.data.conversationId !== event.aggregateId) return;
    await database.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.uncertain, confidence: null, errorCode: 'INBOX_REPLY_ASSESSMENT_CONTEXT_STALE', updatedAt: new Date() })
      .where(and(eq(inboxReplyAssessments.organizationId, event.organizationId), eq(inboxReplyAssessments.conversationId, payload.data.conversationId), eq(inboxReplyAssessments.inboundMessageId, payload.data.inboundMessageId), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.pending)));
  }

  private async completeEvent(event: ReplyAssessmentEvent): Promise<void> {
    await database.update(outboxEvents).set({ status: 'published', publishedAt: new Date(), lastErrorCode: null })
      .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.status, 'pending')));
  }

  private logUnexpectedFailure(stage: string, error: unknown): void {
    this.logger.error(JSON.stringify({ event: 'inbox_reply_assessment', outcome: 'worker_error', stage, ...safeErrorDiagnostics(error) }));
  }
}
