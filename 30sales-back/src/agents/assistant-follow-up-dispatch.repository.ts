import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { database } from '../db';
import { auditEvents, conversations, messagingChannels, messages, outboxEvents, people, tasks } from '../db/schema';

export type FollowUpDispatchPayload = {
  taskId: string;
  conversationId: string;
  taskTitle: string;
};

export type FollowUpDispatchContext = {
  eventId: string;
  organizationId: string;
  taskId: string;
  taskTitle: string;
  conversationId: string;
  channelId: string;
  provider: string;
  providerChannelId: string;
  credentialsCiphertext: string;
  credentialsIv: string;
  credentialsAuthTag: string;
  recipientPhone: string;
  contactFirstName: string;
  contactName: string | null;
  accountName: string | null;
  recentMessages: { direction: string; body: string | null; occurredAt: Date }[];
};

const DISPATCH_EVENT_TYPE = 'agent.follow_up_dispatch';
const RECENT_MESSAGES_LIMIT = 30;

@Injectable()
export class AssistantFollowUpDispatchRepository {
  async claimNextEvent(): Promise<{ id: string; organizationId: string; payload: FollowUpDispatchPayload } | null> {
    return database.transaction(async (transaction) => {
      const [event] = await transaction
        .select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload })
        .from(outboxEvents)
        .where(and(eq(outboxEvents.eventType, DISPATCH_EVENT_TYPE), eq(outboxEvents.status, 'pending'), sql`${outboxEvents.availableAt} <= now()`))
        .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.id))
        .for('update', { skipLocked: true })
        .limit(1);
      if (!event) return null;
      await transaction.update(outboxEvents)
        .set({ availableAt: sql`now() + interval '5 minutes'`, attempts: sql`${outboxEvents.attempts} + 1` })
        .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
      const payload = event.payload as FollowUpDispatchPayload;
      if (!payload?.taskId || !payload?.conversationId) {
        await transaction.update(outboxEvents).set({ status: 'failed', lastErrorCode: 'INVALID_PAYLOAD' })
          .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId)));
        return null;
      }
      return { id: event.id, organizationId: event.organizationId, payload };
    });
  }

  async loadContext(input: { eventId: string; organizationId: string; taskId: string; conversationId: string; taskTitle: string }): Promise<FollowUpDispatchContext | null> {
    const [task] = await database.select({ id: tasks.id, status: tasks.status, autoDispatch: tasks.autoDispatch })
      .from(tasks).where(and(eq(tasks.id, input.taskId), eq(tasks.organizationId, input.organizationId))).limit(1);
    if (!task || task.status !== 'open' || !task.autoDispatch) return null;

    const [row] = await database.select({
      channelId: conversations.channelId, automationMode: conversations.automationMode,
      provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId,
      credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag,
      isActive: messagingChannels.isActive, personPhone: people.phone, personName: people.name,
    }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .innerJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)))
      .limit(1);

    if (!row || !row.isActive || !row.credentialsCiphertext || !row.credentialsIv || !row.credentialsAuthTag) return null;
    if (row.automationMode !== 'assistant') return null;

    const recentMessages = await database.select({ direction: messages.direction, body: messages.bodyText, occurredAt: messages.occurredAt })
      .from(messages)
      .where(and(eq(messages.conversationId, input.conversationId), eq(messages.organizationId, input.organizationId), isNotNull(messages.bodyText), eq(messages.direction, sql`ANY(ARRAY['inbound','outbound']::text[])`)))
      .orderBy(desc(messages.occurredAt)).limit(RECENT_MESSAGES_LIMIT);

    const phone = (row.personPhone ?? '').replace(/\D/g, '');
    if (phone.length < 8 || phone.length > 15 || phone[0] === '0') return null;

    const nameParts = row.personName?.trim().split(/\s+/) ?? [];
    return {
      eventId: input.eventId, organizationId: input.organizationId, taskId: input.taskId, taskTitle: input.taskTitle,
      conversationId: input.conversationId, channelId: row.channelId!,
      provider: row.provider, providerChannelId: row.providerChannelId,
      credentialsCiphertext: row.credentialsCiphertext!, credentialsIv: row.credentialsIv!, credentialsAuthTag: row.credentialsAuthTag!,
      recipientPhone: phone, contactFirstName: nameParts[0] ?? row.personName ?? '', contactName: row.personName,
      accountName: null,
      recentMessages,
    };
  }

  async persistAndComplete(input: { context: FollowUpDispatchContext; bodyText: string; deliveryState: string; externalMessageId: string | null }): Promise<void> {
    const idempotencyKey = `follow-up-dispatch:${input.context.taskId}`;
    const occurredAt = new Date();
    await database.transaction(async (transaction) => {
      await transaction.insert(messages).values({ organizationId: input.context.organizationId, conversationId: input.context.conversationId, direction: 'outbound', actorType: 'assistant', bodyText: input.bodyText, deliveryState: input.deliveryState as never, externalMessageId: input.externalMessageId, idempotencyKey, occurredAt })
        .onConflictDoNothing({ target: [messages.organizationId, messages.conversationId, messages.idempotencyKey] });
      await transaction.update(conversations).set({ lastMessageAt: sql`greatest(coalesce(${conversations.lastMessageAt}, ${occurredAt}), ${occurredAt})`, updatedAt: occurredAt })
        .where(and(eq(conversations.id, input.context.conversationId), eq(conversations.organizationId, input.context.organizationId)));
      await transaction.update(tasks).set({ status: 'completed', completionResult: 'contacted', completedAt: occurredAt, updatedAt: occurredAt })
        .where(and(eq(tasks.id, input.context.taskId), eq(tasks.organizationId, input.context.organizationId), eq(tasks.status, 'open')));
      await transaction.update(outboxEvents).set({ status: 'published', publishedAt: occurredAt })
        .where(and(eq(outboxEvents.id, input.context.eventId), eq(outboxEvents.organizationId, input.context.organizationId)));
      await transaction.insert(auditEvents).values({ organizationId: input.context.organizationId, actorType: 'system', action: 'conversation.assistant_follow_up_dispatched', entityType: 'conversation', entityId: input.context.conversationId, afterState: { taskId: input.context.taskId, deliveryState: input.deliveryState } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.context.organizationId, conversationId: input.context.conversationId, occurredAt: occurredAt.toISOString() })})`);
    });
  }

  async skipAndComplete(input: { eventId: string; organizationId: string; taskId: string; reason: string }): Promise<void> {
    await database.transaction(async (transaction) => {
      await transaction.update(tasks).set({ status: 'completed', completionResult: 'no_response', completedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(tasks.id, input.taskId), eq(tasks.organizationId, input.organizationId), eq(tasks.status, 'open')));
      await transaction.update(outboxEvents).set({ status: 'published', publishedAt: new Date(), lastErrorCode: input.reason })
        .where(and(eq(outboxEvents.id, input.eventId), eq(outboxEvents.organizationId, input.organizationId)));
    });
  }

  async failEvent(input: { eventId: string; organizationId: string; errorCode: string; attempts: number }): Promise<void> {
    const terminal = input.attempts >= 3;
    await database.update(outboxEvents)
      .set({ status: terminal ? 'failed' : 'pending', availableAt: terminal ? undefined : sql`now() + interval '10 minutes'`, lastErrorCode: input.errorCode })
      .where(and(eq(outboxEvents.id, input.eventId), eq(outboxEvents.organizationId, input.organizationId)));
  }
}
