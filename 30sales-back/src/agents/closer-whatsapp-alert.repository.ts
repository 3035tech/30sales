import { Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../db';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { accounts, businessLines, conversations, closerEvents, messagingChannels, people, outboxEvents } from '../db/schema';
import { CLOSER_WHATSAPP_ALERT_EVENT } from './closer-whatsapp-alert.constants';

export type CloserWhatsAppAlertQueueEvent = { id: string; organizationId: string; conversationId: string; attempts: number } & (
  | { kind: 'handoff'; closerEventId: string }
  | { kind: 'monitor'; summary: string; reason: string; nextStep: string }
);
export type CloserWhatsAppAlertContext = { channelId: string; provider: string; providerChannelId: string; credentialsCiphertext: string; credentialsIv: string; credentialsAuthTag: string; summary: string; accountName: string | null; contactName: string; contactPhone: string | null; closerName: string; eventType: string; conversationId: string; businessLineId: string; organizationId: string; kind: 'handoff' | 'monitor'; reason: string | null; nextStep: string | null };
const alertPayloadSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('handoff'), organizationId: z.string().uuid(), conversationId: z.string().uuid(), closerEventId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal('monitor'), organizationId: z.string().uuid(), conversationId: z.string().uuid(), closerUserId: z.string().uuid().optional(), summary: z.string().trim().min(1).max(1000), reason: z.string().trim().min(1).max(300), nextStep: z.string().trim().min(1).max(500) }).strict(),
]);

@Injectable()
export class CloserWhatsAppAlertRepository {
  async claimNextEvent(): Promise<CloserWhatsAppAlertQueueEvent | null> {
    return database.transaction(async (transaction) => {
      await transaction.update(outboxEvents).set({ status: 'failed', lastErrorCode: 'DELIVERY_REVIEW_REQUIRED' })
        .where(and(eq(outboxEvents.eventType, CLOSER_WHATSAPP_ALERT_EVENT), eq(outboxEvents.status, 'processing'), sql`${outboxEvents.availableAt} <= now()`));
      const [candidate] = await transaction.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload })
        .from(outboxEvents).where(and(eq(outboxEvents.eventType, CLOSER_WHATSAPP_ALERT_EVENT), eq(outboxEvents.status, 'pending'), sql`${outboxEvents.availableAt} <= now()`))
        .orderBy(asc(outboxEvents.createdAt), asc(outboxEvents.id)).for('update', { skipLocked: true }).limit(1);
      if (!candidate) return null;
      const parsedPayload = alertPayloadSchema.safeParse(candidate.payload);
      if (!parsedPayload.success || parsedPayload.data.organizationId !== candidate.organizationId) {
        await transaction.update(outboxEvents).set({ status: 'failed', lastErrorCode: 'INVALID_ALERT_PAYLOAD' }).where(and(eq(outboxEvents.id, candidate.id), eq(outboxEvents.organizationId, candidate.organizationId)));
        return null;
      }
      const payload = parsedPayload.data;
      const [claimed] = await transaction.update(outboxEvents).set({ status: 'processing', attempts: sql`${outboxEvents.attempts} + 1`, availableAt: sql`now() + interval '90 seconds'` })
        .where(and(eq(outboxEvents.id, candidate.id), eq(outboxEvents.organizationId, candidate.organizationId), eq(outboxEvents.status, 'pending')))
        .returning({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, attempts: sql<number>`${outboxEvents.attempts}::int` });
      return claimed ? { ...claimed, ...payload } : null;
    });
  }

  async loadContext(event: CloserWhatsAppAlertQueueEvent): Promise<CloserWhatsAppAlertContext | null> {
    if (event.kind === 'monitor') return this.loadMonitorContext(event);
    const [row] = await database.select({
      summary: closerEvents.summary, eventType: closerEvents.eventType, conversationId: conversations.id,
      accountName: accounts.name, contactName: people.name, contactPhone: people.phone, closerName: authUser.name,
      businessLineId: messagingChannels.businessLineId,
    }).from(closerEvents)
      .innerJoin(conversations, and(eq(conversations.id, closerEvents.conversationId), eq(conversations.organizationId, closerEvents.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(accounts, and(eq(accounts.id, conversations.accountId), eq(accounts.organizationId, conversations.organizationId)))
      .innerJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .innerJoin(authMember, and(eq(authMember.userId, closerEvents.assignedToUserId), eq(authMember.organizationId, closerEvents.organizationId)))
      .innerJoin(authUser, eq(authUser.id, authMember.userId))
      .where(and(eq(closerEvents.id, event.closerEventId), eq(closerEvents.organizationId, event.organizationId), eq(closerEvents.conversationId, event.conversationId), eq(closerEvents.status, 'new'), eq(conversations.id, event.conversationId), eq(conversations.automationMode, 'human'))).limit(1);
    if (!row?.businessLineId) return null;
    const alertChannel = await this.findAlertChannel(event.organizationId);
    if (!alertChannel) return null;
    return {
      channelId: alertChannel.channelId, provider: 'evolution', providerChannelId: alertChannel.providerChannelId,
      credentialsCiphertext: alertChannel.credentialsCiphertext, credentialsIv: alertChannel.credentialsIv, credentialsAuthTag: alertChannel.credentialsAuthTag,
      summary: row.summary, accountName: row.accountName, contactName: row.contactName,
      contactPhone: row.contactPhone, closerName: row.closerName, eventType: row.eventType,
      conversationId: row.conversationId, businessLineId: row.businessLineId, organizationId: event.organizationId, kind: 'handoff', reason: null, nextStep: null,
    };
  }

  private async loadMonitorContext(event: Extract<CloserWhatsAppAlertQueueEvent, { kind: 'monitor' }>): Promise<CloserWhatsAppAlertContext | null> {
    const [row] = await database.select({
      accountName: accounts.name, contactName: people.name, contactPhone: people.phone,
      businessLineId: messagingChannels.businessLineId,
    }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId), eq(businessLines.status, 'active')))
      .leftJoin(accounts, and(eq(accounts.id, conversations.accountId), eq(accounts.organizationId, conversations.organizationId)))
      .innerJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, event.conversationId), eq(conversations.organizationId, event.organizationId), eq(conversations.whatsappBlocked, false))).limit(1);
    if (!row?.businessLineId) return null;
    const alertChannel = await this.findAlertChannel(event.organizationId);
    if (!alertChannel) return null;
    return {
      channelId: alertChannel.channelId, provider: 'evolution', providerChannelId: alertChannel.providerChannelId,
      credentialsCiphertext: alertChannel.credentialsCiphertext, credentialsIv: alertChannel.credentialsIv, credentialsAuthTag: alertChannel.credentialsAuthTag,
      summary: event.summary, accountName: row.accountName, contactName: row.contactName, contactPhone: row.contactPhone,
      closerName: 'Quem assumir primeiro no Inbox', eventType: 'buying_intent', conversationId: event.conversationId,
      businessLineId: row.businessLineId, organizationId: event.organizationId, kind: 'monitor', reason: event.reason, nextStep: event.nextStep,
    };
  }

  private async findAlertChannel(organizationId: string): Promise<{ channelId: string; providerChannelId: string; credentialsCiphertext: string; credentialsIv: string; credentialsAuthTag: string } | null> {
    const [channel] = await database.select({
      channelId: messagingChannels.id,
      providerChannelId: messagingChannels.providerChannelId,
      credentialsCiphertext: messagingChannels.credentialsCiphertext,
      credentialsIv: messagingChannels.credentialsIv,
      credentialsAuthTag: messagingChannels.credentialsAuthTag,
    }).from(messagingChannels)
      .where(and(
        eq(messagingChannels.organizationId, organizationId),
        eq(messagingChannels.provider, 'evolution'),
        eq(messagingChannels.isActive, true),
        sql`${messagingChannels.credentialsCiphertext} is not null`,
        sql`${messagingChannels.credentialsIv} is not null`,
        sql`${messagingChannels.credentialsAuthTag} is not null`,
      ))
      .orderBy(asc(messagingChannels.createdAt)).limit(1);
    if (!channel?.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag) return null;
    return { channelId: channel.channelId, providerChannelId: channel.providerChannelId, credentialsCiphertext: channel.credentialsCiphertext, credentialsIv: channel.credentialsIv, credentialsAuthTag: channel.credentialsAuthTag };
  }

  async complete(event: CloserWhatsAppAlertQueueEvent): Promise<void> {
    await database.update(outboxEvents).set({ status: 'published', publishedAt: new Date(), lastErrorCode: null })
      .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CLOSER_WHATSAPP_ALERT_EVENT), eq(outboxEvents.status, 'processing')));
  }

  async fail(event: CloserWhatsAppAlertQueueEvent, errorCode: string, terminal: boolean): Promise<void> {
    const retryDelaySeconds = Math.min(300, 15 * 2 ** Math.max(0, event.attempts - 1));
    await database.update(outboxEvents).set({ status: terminal || event.attempts >= 5 ? 'failed' : 'pending', availableAt: new Date(Date.now() + retryDelaySeconds * 1000), lastErrorCode: errorCode })
      .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.organizationId, event.organizationId), eq(outboxEvents.eventType, CLOSER_WHATSAPP_ALERT_EVENT), eq(outboxEvents.status, 'processing')));
  }
}
