import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { database } from '../db';
import { conversations, conversationTagLinks, conversationTags, messagingChannels, outboxEvents, people } from '../db/schema';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';
import { EVO_TAG_ADD_EVENT, EVO_TAG_REMOVE_EVENT, EVO_TAG_SYNC_BACKOFF_MINUTES, EVO_TAG_SYNC_MAX_ATTEMPTS } from './evolution-tag-sync.constants';
import type { EvolutionTagRemoveSync } from './inbox-tag.repository';

type TagSyncAddEvent = { readonly id: string; readonly organizationId: string; readonly conversationId: string; readonly tagId: string; readonly tagName: string; readonly attempts: number };
type TagSyncRemoveEvent = { readonly id: string; readonly organizationId: string; readonly sync: EvolutionTagRemoveSync; readonly attempts: number };

@Injectable()
export class InboxConversationTagSyncRepository {
  constructor(private readonly accessRepo: InboxConversationAccessRepository) {}

  async getEvolutionTagSyncTarget(organizationId: string, conversationId: string, tagId: string, userId: string, isPlatformOrganizationContext = false) {
    if (!isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId)) return null;
    const [target] = await database.select({ provider: conversations.provider, channelId: messagingChannels.id, instanceName: messagingChannels.providerChannelId, phone: people.phone, labelName: conversationTags.name, labelId: conversationTagLinks.providerLabelId, origin: conversationTagLinks.origin, ciphertext: messagingChannels.credentialsCiphertext, iv: messagingChannels.credentialsIv, authTag: messagingChannels.credentialsAuthTag }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .innerJoin(conversationTagLinks, and(eq(conversationTagLinks.conversationId, conversations.id), eq(conversationTagLinks.organizationId, conversations.organizationId), eq(conversationTagLinks.tagId, tagId)))
      .innerJoin(conversationTags, and(eq(conversationTags.id, conversationTagLinks.tagId), eq(conversationTags.organizationId, conversationTagLinks.organizationId)))
      .where(and(eq(conversations.organizationId, organizationId), eq(conversations.id, conversationId), eq(conversations.ownerUserId, userId))).limit(1);
    return target ?? null;
  }

  async getFailedAddTagSyncs(limit = 50): Promise<Array<{ organizationId: string; conversationId: string; tagId: string; tagName: string; phone: string; instanceName: string; channelId: string; ciphertext: string; iv: string; authTag: string }>> {
    const rows = await database
      .select({ organizationId: conversationTagLinks.organizationId, conversationId: conversationTagLinks.conversationId, tagId: conversationTagLinks.tagId, tagName: conversationTags.name, phone: people.phone, instanceName: messagingChannels.providerChannelId, channelId: messagingChannels.id, ciphertext: messagingChannels.credentialsCiphertext, iv: messagingChannels.credentialsIv, authTag: messagingChannels.credentialsAuthTag })
      .from(conversationTagLinks)
      .innerJoin(conversations, and(eq(conversations.id, conversationTagLinks.conversationId), eq(conversations.organizationId, conversationTagLinks.organizationId)))
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .innerJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .innerJoin(conversationTags, and(eq(conversationTags.id, conversationTagLinks.tagId), eq(conversationTags.organizationId, conversationTagLinks.organizationId)))
      .where(and(eq(conversationTagLinks.providerSyncState, 'failed'), eq(conversations.provider, 'evolution'), isNotNull(people.phone), isNotNull(messagingChannels.credentialsCiphertext)))
      .limit(limit);
    return rows.filter((r): r is typeof r & { phone: string; ciphertext: string; iv: string; authTag: string } => r.phone !== null && r.ciphertext !== null && r.iv !== null && r.authTag !== null);
  }

  async setEvolutionTagProviderState(organizationId: string, conversationId: string, tagId: string, state: 'provider_accepted' | 'failed', providerLabelId: string | null): Promise<void> {
    await database.update(conversationTagLinks).set({ providerSyncState: state, providerLabelId, ...(state === 'provider_accepted' ? { origin: 'both' } : {}) })
      .where(and(eq(conversationTagLinks.organizationId, organizationId), eq(conversationTagLinks.conversationId, conversationId), eq(conversationTagLinks.tagId, tagId)));
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId, conversationId, occurredAt: new Date().toISOString() })})`);
  }

  async claimTagAddEvent(): Promise<TagSyncAddEvent | null> {
    return database.transaction(async (tx) => {
      const [row] = await tx.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, aggregateId: outboxEvents.aggregateId, payload: outboxEvents.payload, attempts: outboxEvents.attempts })
        .from(outboxEvents).where(and(eq(outboxEvents.eventType, EVO_TAG_ADD_EVENT), eq(outboxEvents.status, 'pending'), lte(outboxEvents.availableAt, sql`now()`)))
        .orderBy(outboxEvents.availableAt).for('update', { skipLocked: true }).limit(1);
      if (!row) return null;
      await tx.update(outboxEvents).set({ status: 'processing' }).where(eq(outboxEvents.id, row.id));
      const p = row.payload as Record<string, unknown>;
      return { id: row.id, organizationId: row.organizationId, conversationId: row.aggregateId, tagId: String(p['tagId'] ?? ''), tagName: String(p['tagName'] ?? ''), attempts: Number(row.attempts) };
    });
  }

  async claimTagRemoveEvent(): Promise<TagSyncRemoveEvent | null> {
    return database.transaction(async (tx) => {
      const [row] = await tx.select({ id: outboxEvents.id, organizationId: outboxEvents.organizationId, payload: outboxEvents.payload, attempts: outboxEvents.attempts })
        .from(outboxEvents).where(and(eq(outboxEvents.eventType, EVO_TAG_REMOVE_EVENT), eq(outboxEvents.status, 'pending'), lte(outboxEvents.availableAt, sql`now()`)))
        .orderBy(outboxEvents.availableAt).for('update', { skipLocked: true }).limit(1);
      if (!row) return null;
      await tx.update(outboxEvents).set({ status: 'processing' }).where(eq(outboxEvents.id, row.id));
      const p = row.payload as Record<string, unknown>;
      return { id: row.id, organizationId: row.organizationId, sync: { instanceName: String(p['instanceName'] ?? ''), channelId: String(p['channelId'] ?? ''), phone: String(p['phone'] ?? ''), providerLabelId: String(p['providerLabelId'] ?? ''), ciphertext: String(p['ciphertext'] ?? ''), iv: String(p['iv'] ?? ''), authTag: String(p['authTag'] ?? '') }, attempts: Number(row.attempts) };
    });
  }

  async getTagAddSyncTarget(organizationId: string, conversationId: string, tagId: string): Promise<{ channelId: string; instanceName: string; phone: string; ciphertext: string; iv: string; authTag: string } | null> {
    const [row] = await database.select({ channelId: messagingChannels.id, instanceName: messagingChannels.providerChannelId, phone: people.phone, ciphertext: messagingChannels.credentialsCiphertext, iv: messagingChannels.credentialsIv, authTag: messagingChannels.credentialsAuthTag })
      .from(conversations).innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .innerJoin(conversationTagLinks, and(eq(conversationTagLinks.conversationId, conversations.id), eq(conversationTagLinks.organizationId, conversations.organizationId), eq(conversationTagLinks.tagId, tagId)))
      .where(and(eq(conversations.organizationId, organizationId), eq(conversations.id, conversationId), eq(conversations.provider, 'evolution'), isNotNull(people.phone), isNotNull(messagingChannels.credentialsCiphertext))).limit(1);
    if (!row?.phone || !row.ciphertext || !row.iv || !row.authTag) return null;
    return { channelId: row.channelId, instanceName: row.instanceName, phone: row.phone, ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag };
  }

  async markTagSyncPublished(eventId: string): Promise<void> {
    await database.update(outboxEvents).set({ status: 'published', publishedAt: new Date() }).where(eq(outboxEvents.id, eventId));
  }

  async scheduleTagSyncRetry(eventId: string, attemptsDone: number): Promise<void> {
    const delayMinutes = EVO_TAG_SYNC_BACKOFF_MINUTES[Math.min(attemptsDone, EVO_TAG_SYNC_BACKOFF_MINUTES.length - 1)] ?? 120;
    const availableAt = new Date(Date.now() + delayMinutes * 60_000);
    await database.update(outboxEvents).set({ status: 'pending', attempts: sql`${outboxEvents.attempts} + 1`, availableAt }).where(eq(outboxEvents.id, eventId));
  }

  async abandonTagSync(eventId: string, errorCode: string): Promise<void> {
    await database.update(outboxEvents).set({ status: 'failed', lastErrorCode: errorCode }).where(eq(outboxEvents.id, eventId));
  }

  async syncEvolutionLabelAssociation(input: { organizationId: string; channelId: string; externalConversationId: string; labelId: string; labelName: string; color: string; action: 'add' | 'remove' }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.channelId, input.channelId), eq(conversations.provider, 'evolution'), eq(conversations.externalConversationId, input.externalConversationId))).limit(1);
      if (!conversation) return false;
      const normalizedName = input.labelName.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
      if (!normalizedName || normalizedName.length > 64) return false;
      const [tag] = await transaction.insert(conversationTags).values({ organizationId: input.organizationId, name: input.labelName.trim().slice(0, 64), normalizedName, color: input.color })
        .onConflictDoUpdate({ target: [conversationTags.organizationId, conversationTags.normalizedName], set: { name: input.labelName.trim().slice(0, 64), color: input.color } }).returning({ id: conversationTags.id });
      if (input.action === 'add') {
        const [link] = await transaction.insert(conversationTagLinks).values({ organizationId: input.organizationId, conversationId: conversation.id, tagId: tag.id, origin: 'whatsapp', providerLabelId: input.labelId, providerSyncState: 'provider_confirmed' })
          .onConflictDoUpdate({ target: [conversationTagLinks.organizationId, conversationTagLinks.conversationId, conversationTagLinks.tagId], set: { origin: sql`case when ${conversationTagLinks.origin} in ('local', 'both') then 'both' else 'whatsapp' end`, providerLabelId: input.labelId, providerSyncState: 'provider_confirmed' } }).returning({ id: conversationTagLinks.id });
        if (link) await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
        return Boolean(link);
      }
      const [link] = await transaction.select({ origin: conversationTagLinks.origin }).from(conversationTagLinks).where(and(eq(conversationTagLinks.organizationId, input.organizationId), eq(conversationTagLinks.conversationId, conversation.id), eq(conversationTagLinks.tagId, tag.id))).limit(1);
      if (!link) return false;
      if (link.origin === 'local' || link.origin === 'both') {
        await transaction.update(conversationTagLinks).set({ origin: 'local', providerLabelId: null, providerSyncState: 'local' }).where(and(eq(conversationTagLinks.organizationId, input.organizationId), eq(conversationTagLinks.conversationId, conversation.id), eq(conversationTagLinks.tagId, tag.id)));
      } else {
        await transaction.delete(conversationTagLinks).where(and(eq(conversationTagLinks.organizationId, input.organizationId), eq(conversationTagLinks.conversationId, conversation.id), eq(conversationTagLinks.tagId, tag.id)));
      }
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
      return true;
    });
  }
}
