import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { database } from '../db';
import { auditEvents, conversationTagLinks, conversationTags, conversations, outboxEvents } from '../db/schema';
import { ConversationTagDto, ConversationTagMutationDto, ConversationTagRemoveDto } from './inbox.dto';
import { InboxConversationRepository } from './inbox-conversation.repository';
import { EVO_TAG_ADD_EVENT, EVO_TAG_REMOVE_EVENT, EVO_TAG_SYNC_AGGREGATE_TYPE } from './evolution-tag-sync.constants';

export type EvolutionTagRemoveSync = { readonly instanceName: string; readonly channelId: string; readonly phone: string; readonly providerLabelId: string; readonly ciphertext: string; readonly iv: string; readonly authTag: string };

@Injectable()
export class InboxTagRepository {
  constructor(private readonly convRepo: InboxConversationRepository) {}

  async listTags(organizationId: string): Promise<ConversationTagDto[]> {
    const rows = await database.select({ id: conversationTags.id, name: conversationTags.name, color: conversationTags.color }).from(conversationTags)
      .where(eq(conversationTags.organizationId, organizationId)).orderBy(asc(conversationTags.name));
    return rows.map((row) => new ConversationTagDto(row.id, row.name, row.color));
  }

  async addTag(input: ConversationTagMutationDto): Promise<ConversationTagDto | 'not_found' | 'not_owner'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation) return 'not_found';
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId) return 'not_owner';
      const name = input.name.trim().replace(/\s+/g, ' ');
      const normalizedName = name.toLocaleLowerCase('en-US');
      const [tag] = await transaction.insert(conversationTags).values({ organizationId: input.organizationId, name, normalizedName, color: input.color, createdByUserId: input.actorUserId })
        .onConflictDoUpdate({ target: [conversationTags.organizationId, conversationTags.normalizedName], set: { name } })
        .returning({ id: conversationTags.id, name: conversationTags.name, color: conversationTags.color });
      const [link] = await transaction.insert(conversationTagLinks).values({ organizationId: input.organizationId, conversationId: input.conversationId, tagId: tag.id, createdByUserId: input.actorUserId })
        .onConflictDoNothing({ target: [conversationTagLinks.organizationId, conversationTagLinks.conversationId, conversationTagLinks.tagId] }).returning({ id: conversationTagLinks.id });
      if (link) {
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.tag_added', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, afterState: { tagId: tag.id, tagName: tag.name } });
        await transaction.insert(outboxEvents).values({ organizationId: input.organizationId, eventType: EVO_TAG_ADD_EVENT, aggregateType: EVO_TAG_SYNC_AGGREGATE_TYPE, aggregateId: input.conversationId, idempotencyKey: `evo_tag_add:${input.conversationId}:${tag.id}`, payload: { tagId: tag.id, tagName: tag.name } }).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
      }
      return new ConversationTagDto(tag.id, tag.name, tag.color);
    });
  }

  async removeTag(input: ConversationTagRemoveDto, evolutionSync?: EvolutionTagRemoveSync): Promise<'ok' | 'not_found' | 'not_owner'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation) return 'not_found';
      if (!await this.convRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId) return 'not_owner';
      const [removed] = await transaction.delete(conversationTagLinks).where(and(eq(conversationTagLinks.organizationId, input.organizationId), eq(conversationTagLinks.conversationId, input.conversationId), eq(conversationTagLinks.tagId, input.tagId))).returning({ tagId: conversationTagLinks.tagId });
      if (removed) {
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.tag_removed', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, afterState: { tagId: input.tagId } });
        if (evolutionSync) await transaction.insert(outboxEvents).values({ organizationId: input.organizationId, eventType: EVO_TAG_REMOVE_EVENT, aggregateType: EVO_TAG_SYNC_AGGREGATE_TYPE, aggregateId: input.conversationId, idempotencyKey: `evo_tag_remove:${input.conversationId}:${input.tagId}:${input.correlationId ?? Date.now()}`, payload: evolutionSync }).onConflictDoNothing({ target: [outboxEvents.organizationId, outboxEvents.idempotencyKey] });
      }
      return 'ok';
    });
  }
}
