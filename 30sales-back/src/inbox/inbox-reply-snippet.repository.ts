import { Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { database } from '../db';
import { auditEvents, businessLines, inboxReplySnippets } from '../db/schema';
import { InboxReplySnippetDto, type InboxReplySnippetCreateCommandDto, type InboxReplySnippetUpdateCommandDto, type InboxReplySnippetDeleteCommandDto } from './inbox.dto';
import { AUDIT_ACTOR_TYPE } from '../auth/authorization.constants';
import { INBOX_REPLY_SNIPPET_AUDIT, INBOX_REPLY_SNIPPET_CATEGORY_VALUES } from './inbox.constants';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { isUniqueViolation } from './inbox.repository.helpers';
import { InboxConversationRepository } from './inbox-conversation.repository';

function toInboxReplySnippetDto(row: { id: string; businessLineId: string; title: string; category: string; bodyText: string; updatedAt: Date }): InboxReplySnippetDto {
  const category = INBOX_REPLY_SNIPPET_CATEGORY_VALUES.find((value) => value === row.category);
  if (!category) throw new Error('Persisted reply snippet has an unsupported category.');
  return new InboxReplySnippetDto(row.id, row.businessLineId, row.title, category, row.bodyText, row.updatedAt.toISOString());
}

@Injectable()
export class InboxReplySnippetRepository {
  constructor(private readonly convRepo: InboxConversationRepository) {}

  async listReplySnippets(organizationId: string, businessLineId: string, userId: string, canManageAll: boolean): Promise<InboxReplySnippetDto[] | null> {
    if (!canManageAll && !(await this.convRepo.accessibleBusinessLineIds(organizationId, userId)).includes(businessLineId)) return null;
    const [line] = await database.select({ id: businessLines.id }).from(businessLines)
      .where(and(eq(businessLines.id, businessLineId), eq(businessLines.organizationId, organizationId))).limit(1);
    if (!line) return null;
    const rows = await database.select({ id: inboxReplySnippets.id, businessLineId: inboxReplySnippets.businessLineId, title: inboxReplySnippets.title, category: inboxReplySnippets.category, bodyText: inboxReplySnippets.bodyText, updatedAt: inboxReplySnippets.updatedAt }).from(inboxReplySnippets)
      .where(and(eq(inboxReplySnippets.organizationId, organizationId), eq(inboxReplySnippets.businessLineId, businessLineId)))
      .orderBy(asc(inboxReplySnippets.category), asc(inboxReplySnippets.title));
    return rows.map(toInboxReplySnippetDto);
  }

  async createReplySnippet(input: InboxReplySnippetCreateCommandDto): Promise<InboxReplySnippetDto | 'not_found' | 'title_conflict'> {
    try {
      return await database.transaction(async (transaction) => {
        const [line] = await transaction.select({ id: businessLines.id }).from(businessLines)
          .where(and(eq(businessLines.id, input.input.businessLineId), eq(businessLines.organizationId, input.organizationId), eq(businessLines.status, BUSINESS_LINE_STATUS.active))).limit(1);
        if (!line) return 'not_found';
        const [created] = await transaction.insert(inboxReplySnippets).values({ organizationId: input.organizationId, businessLineId: line.id, title: input.input.title, category: input.input.category, bodyText: input.input.bodyText, createdByUserId: input.actorUserId, updatedByUserId: input.actorUserId })
          .onConflictDoNothing().returning({ id: inboxReplySnippets.id, businessLineId: inboxReplySnippets.businessLineId, title: inboxReplySnippets.title, category: inboxReplySnippets.category, bodyText: inboxReplySnippets.bodyText, updatedAt: inboxReplySnippets.updatedAt });
        if (!created) return 'title_conflict';
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: INBOX_REPLY_SNIPPET_AUDIT.created, entityType: INBOX_REPLY_SNIPPET_AUDIT.entityType, entityId: created.id, correlationId: input.correlationId, afterState: { businessLineId: created.businessLineId, title: created.title, category: created.category } });
        return toInboxReplySnippetDto(created);
      });
    } catch (error) {
      if (isUniqueViolation(error)) return 'title_conflict';
      throw error;
    }
  }

  async updateReplySnippet(input: InboxReplySnippetUpdateCommandDto): Promise<InboxReplySnippetDto | 'not_found' | 'title_conflict'> {
    try {
      return await database.transaction(async (transaction) => {
        const [current] = await transaction.select({ id: inboxReplySnippets.id, businessLineId: inboxReplySnippets.businessLineId, title: inboxReplySnippets.title, category: inboxReplySnippets.category, bodyText: inboxReplySnippets.bodyText }).from(inboxReplySnippets)
          .where(and(eq(inboxReplySnippets.id, input.snippetId), eq(inboxReplySnippets.organizationId, input.organizationId))).for('update').limit(1);
        if (!current) return 'not_found';
        const [updated] = await transaction.update(inboxReplySnippets).set({ title: input.input.title, category: input.input.category, bodyText: input.input.bodyText, updatedByUserId: input.actorUserId, updatedAt: new Date() })
          .where(and(eq(inboxReplySnippets.id, input.snippetId), eq(inboxReplySnippets.organizationId, input.organizationId)))
          .returning({ id: inboxReplySnippets.id, businessLineId: inboxReplySnippets.businessLineId, title: inboxReplySnippets.title, category: inboxReplySnippets.category, bodyText: inboxReplySnippets.bodyText, updatedAt: inboxReplySnippets.updatedAt });
        if (!updated) return 'not_found';
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: INBOX_REPLY_SNIPPET_AUDIT.updated, entityType: INBOX_REPLY_SNIPPET_AUDIT.entityType, entityId: updated.id, correlationId: input.correlationId, beforeState: { title: current.title, category: current.category }, afterState: { title: updated.title, category: updated.category } });
        return toInboxReplySnippetDto(updated);
      });
    } catch (error) {
      if (isUniqueViolation(error)) return 'title_conflict';
      throw error;
    }
  }

  async deleteReplySnippet(input: InboxReplySnippetDeleteCommandDto): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const [deleted] = await transaction.delete(inboxReplySnippets)
        .where(and(eq(inboxReplySnippets.id, input.snippetId), eq(inboxReplySnippets.organizationId, input.organizationId)))
        .returning({ id: inboxReplySnippets.id, businessLineId: inboxReplySnippets.businessLineId, title: inboxReplySnippets.title, category: inboxReplySnippets.category });
      if (!deleted) return false;
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: AUDIT_ACTOR_TYPE.user, action: INBOX_REPLY_SNIPPET_AUDIT.deleted, entityType: INBOX_REPLY_SNIPPET_AUDIT.entityType, entityId: deleted.id, correlationId: input.correlationId, beforeState: { businessLineId: deleted.businessLineId, title: deleted.title, category: deleted.category } });
      return true;
    });
  }
}
