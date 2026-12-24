import { Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { database } from '../db';
import { auditEvents, businessLineMembers, businessLines, conversations, inboxReplyAssessments, messages, messagingChannels, userNotifications } from '../db/schema';
import { member as authMember } from '../db/auth-schema';
import { ConversationAssignDto, ConversationAutomationUpdateDto, ConversationControlDto, ConversationControlResultDto, ConversationReplyAssessmentRestoreDto, ConversationStatusUpdateDto, conversationAutomationModeSchema, conversationStatusUpdateSchema } from './inbox.dto';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { conversationAssigneeRoleValues, type InboxTransaction } from './inbox.repository.helpers';
import { INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY, INBOX_REPLY_ASSESSMENT_OUTCOME } from './inbox-reply-assessment.constants';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';
import { desc } from 'drizzle-orm';

@Injectable()
export class InboxConversationControlRepository {
  constructor(private readonly accessRepo: InboxConversationAccessRepository) {}

  private async canAssignToLineInTransaction(transaction: InboxTransaction, organizationId: string, conversationId: string, assigneeUserId: string): Promise<boolean> {
    const [assignee] = await transaction.select({ id: authMember.id }).from(authMember)
      .where(and(eq(authMember.organizationId, organizationId), eq(authMember.userId, assigneeUserId), sql`string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${conversationAssigneeRoleValues}]::text[]`)).for('share').limit(1);
    if (!assignee) return false;
    const [channel] = await transaction.select({ businessLineId: messagingChannels.businessLineId }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
    if (!channel?.businessLineId) return false;
    const [line] = await transaction.select({ id: businessLines.id, status: businessLines.status }).from(businessLines)
      .where(and(eq(businessLines.id, channel.businessLineId), eq(businessLines.organizationId, organizationId))).for('share').limit(1);
    if (!line || line.status !== BUSINESS_LINE_STATUS.active) return false;
    const [lineMembership] = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, line.id), eq(businessLineMembers.memberId, assignee.id))).for('share').limit(1);
    return Boolean(lineMembership);
  }

  async claim(input: ConversationControlDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!current) return 'not_found';
      if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && current.ownerUserId && current.ownerUserId !== input.actorUserId) return 'owned';
      if (current.ownerUserId === input.actorUserId && current.automationMode === 'human') return new ConversationControlResultDto(current.id, input.actorUserId, 'human');
      const [updated] = await transaction.update(conversations).set({ ownerUserId: input.actorUserId, automationMode: 'human', updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).returning({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.claimed', entityType: 'conversation', entityId: updated.id, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId, automationMode: current.automationMode }, afterState: { ownerUserId: updated.ownerUserId, automationMode: updated.automationMode } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: updated.id, occurredAt: new Date().toISOString() })})`);
      return new ConversationControlResultDto(updated.id, updated.ownerUserId, conversationAutomationModeSchema.parse(updated.automationMode));
    });
  }

  async release(input: ConversationControlDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!current) return 'not_found';
      if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && current.ownerUserId && current.ownerUserId !== input.actorUserId) return 'owned';
      if (!current.ownerUserId && current.automationMode === 'assistant') return new ConversationControlResultDto(current.id, null, 'assistant');
      const [updated] = await transaction.update(conversations).set({ ownerUserId: null, automationMode: 'assistant', updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).returning({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.released', entityType: 'conversation', entityId: updated.id, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId, automationMode: current.automationMode }, afterState: { ownerUserId: updated.ownerUserId, automationMode: updated.automationMode } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: updated.id, occurredAt: new Date().toISOString() })})`);
      return new ConversationControlResultDto(updated.id, updated.ownerUserId, conversationAutomationModeSchema.parse(updated.automationMode));
    });
  }

  async assign(input: ConversationAssignDto): Promise<ConversationControlResultDto | 'owned' | 'not_found' | 'invalid_assignee'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!current) return 'not_found';
      if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!await this.canAssignToLineInTransaction(transaction, input.organizationId, input.conversationId, input.ownerUserId)) return 'invalid_assignee';
      if (!input.isPlatformOrganizationContext && current.ownerUserId && current.ownerUserId !== input.actorUserId) return 'owned';
      const [membership] = await transaction.select({ id: authMember.id }).from(authMember)
        .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, input.ownerUserId), sql`string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${conversationAssigneeRoleValues}]::text[]`)).for('share').limit(1);
      if (!membership) return 'invalid_assignee';
      if (current.ownerUserId === input.ownerUserId && current.automationMode === 'human') return new ConversationControlResultDto(current.id, input.ownerUserId, 'human');
      const [updated] = await transaction.update(conversations).set({ ownerUserId: input.ownerUserId, automationMode: 'human', updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).returning({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode });
      const [auditEvent] = await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.assigned', entityType: 'conversation', entityId: updated.id, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId, automationMode: current.automationMode }, afterState: { ownerUserId: updated.ownerUserId, automationMode: updated.automationMode } }).returning({ id: auditEvents.id });
      if (input.ownerUserId !== input.actorUserId) await transaction.insert(userNotifications).values({ organizationId: input.organizationId, recipientUserId: input.ownerUserId, conversationId: updated.id, notificationType: 'conversation_assigned', idempotencyKey: `conversation-assigned:${auditEvent.id}` }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: updated.id, occurredAt: new Date().toISOString() })})`);
      return new ConversationControlResultDto(updated.id, updated.ownerUserId, conversationAutomationModeSchema.parse(updated.automationMode));
    });
  }

  async setAutomationMode(input: ConversationAutomationUpdateDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!current) return 'not_found';
      if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && current.ownerUserId && current.ownerUserId !== input.actorUserId) return 'owned';
      const ownerUserId = input.mode === 'assistant' ? null : input.mode === 'human' ? input.actorUserId : current.ownerUserId;
      if (current.ownerUserId === ownerUserId && current.automationMode === input.mode) return new ConversationControlResultDto(current.id, current.ownerUserId, input.mode);
      const [updated] = await transaction.update(conversations).set({ ownerUserId, automationMode: input.mode, updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).returning({ id: conversations.id, ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: input.mode === 'assistant' ? 'conversation.assistant_resumed' : input.mode === 'paused' ? 'conversation.assistant_paused' : 'conversation.human_mode_set', entityType: 'conversation', entityId: updated.id, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId, automationMode: current.automationMode }, afterState: { ownerUserId: updated.ownerUserId, automationMode: updated.automationMode } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: updated.id, occurredAt: new Date().toISOString() })})`);
      return new ConversationControlResultDto(updated.id, updated.ownerUserId, conversationAutomationModeSchema.parse(updated.automationMode));
    });
  }

  async setStatus(input: ConversationStatusUpdateDto): Promise<{ id: string; status: 'open' | 'resolved' } | 'not_owner' | 'not_found'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ id: conversations.id, status: conversations.status, ownerUserId: conversations.ownerUserId })
        .from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!current) return 'not_found';
      if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && current.ownerUserId !== input.actorUserId) return 'not_owner';
      if (current.status === input.status) return { id: current.id, status: input.status };
      const [updated] = await transaction.update(conversations).set({ status: input.status, updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)))
        .returning({ id: conversations.id, status: conversations.status });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: input.status === 'resolved' ? 'conversation.resolved' : 'conversation.reopened', entityType: 'conversation', entityId: updated.id, correlationId: input.correlationId, beforeState: { status: current.status }, afterState: { status: updated.status } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: updated.id, occurredAt: new Date().toISOString() })})`);
      return { id: updated.id, status: conversationStatusUpdateSchema.shape.status.parse(updated.status) };
    });
  }

  async restoreReplyAssessment(input: ConversationReplyAssessmentRestoreDto): Promise<{ id: string; outcome: 'needs_reply' } | 'not_owner' | 'not_found' | 'not_restorable'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, status: conversations.status, automationMode: conversations.automationMode, conversationType: conversations.conversationType, ownerUserId: conversations.ownerUserId })
        .from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation || !await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId) return 'not_owner';
      if (!['open', 'pending'].includes(conversation.status) || conversation.automationMode !== 'human' || conversation.conversationType !== 'direct') return 'not_restorable';

      const [latestWaitingInbound] = await transaction.select({ id: messages.id }).from(messages)
        .where(and(
          eq(messages.organizationId, input.organizationId),
          eq(messages.conversationId, input.conversationId),
          eq(messages.direction, 'inbound'),
          sql`not exists (
            select 1 from messages outbound
            where outbound.organization_id = ${input.organizationId}
              and outbound.conversation_id = ${input.conversationId}
              and outbound.direction = 'outbound'
              and outbound.actor_type = 'user'
              and (outbound.delivery_state in ('accepted', 'delivered', 'read') or outbound.provider_metadata->'evolution'->>'source' = 'provider_echo')
              and (outbound.occurred_at > ${messages.occurredAt} or (outbound.occurred_at = ${messages.occurredAt} and outbound.id > ${messages.id}))
          )`,
          sql`not exists (
            select 1 from messages newer_inbound
            where newer_inbound.organization_id = ${input.organizationId}
              and newer_inbound.conversation_id = ${input.conversationId}
              and newer_inbound.direction = 'inbound'
              and (newer_inbound.occurred_at > ${messages.occurredAt} or (newer_inbound.occurred_at = ${messages.occurredAt} and newer_inbound.id > ${messages.id}))
          )`,
        )).orderBy(desc(messages.occurredAt), desc(messages.id)).limit(1);
      if (!latestWaitingInbound) return 'not_restorable';

      const [assessment] = await transaction.select({ outcome: inboxReplyAssessments.outcome, modelKey: inboxReplyAssessments.modelKey })
        .from(inboxReplyAssessments)
        .where(and(eq(inboxReplyAssessments.organizationId, input.organizationId), eq(inboxReplyAssessments.conversationId, input.conversationId), eq(inboxReplyAssessments.inboundMessageId, latestWaitingInbound.id), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.resolved), sql`${inboxReplyAssessments.modelKey} is not null`, sql`${inboxReplyAssessments.modelKey} <> ${INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY}`))
        .for('update').limit(1);
      if (!assessment) return 'not_restorable';

      const [updated] = await transaction.update(inboxReplyAssessments).set({ outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply, modelKey: INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY, confidence: null, errorCode: null, updatedAt: new Date() })
        .where(and(eq(inboxReplyAssessments.organizationId, input.organizationId), eq(inboxReplyAssessments.conversationId, input.conversationId), eq(inboxReplyAssessments.inboundMessageId, latestWaitingInbound.id), eq(inboxReplyAssessments.outcome, INBOX_REPLY_ASSESSMENT_OUTCOME.resolved)))
        .returning({ id: inboxReplyAssessments.inboundMessageId });
      if (!updated) return 'not_restorable';

      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'inbox.reply_wait_assessment_overridden', entityType: 'conversation', entityId: conversation.id, correlationId: input.correlationId, beforeState: { outcome: assessment.outcome, inboundMessageId: latestWaitingInbound.id }, afterState: { outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply, source: 'human_override' } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: new Date().toISOString() })})`);
      return { id: conversation.id, outcome: INBOX_REPLY_ASSESSMENT_OUTCOME.needsReply };
    });
  }
}
