import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import { database } from '../db';
import { businessLineMembers, businessLines, conversations, messagingChannels } from '../db/schema';
import { member as authMember } from '../db/auth-schema';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { type InboxTransaction } from './inbox.repository.helpers';

@Injectable()
export class InboxConversationAccessRepository {
  async canAccessConversationLine(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<boolean> {
    if (isPlatformOrganizationContext) {
      const [conversation] = await database.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
      return Boolean(conversation);
    }
    const [membership] = await database.select({ role: authMember.role }).from(authMember)
      .where(and(eq(authMember.organizationId, organizationId), eq(authMember.userId, userId))).limit(1);
    if (!membership) return false;
    if (hasOrganizationRole(membership.role, ORGANIZATION_MANAGEMENT_ROLES)) {
      const [conversation] = await database.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
      return Boolean(conversation);
    }
    const [lineAccess] = await database.select({ id: conversations.id }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
      .innerJoin(businessLineMembers, and(eq(businessLineMembers.businessLineId, businessLines.id), eq(businessLineMembers.organizationId, businessLines.organizationId)))
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId), eq(authMember.userId, userId), eq(businessLines.status, BUSINESS_LINE_STATUS.active))).limit(1);
    return Boolean(lineAccess);
  }

  async listUsersWithConversationAccess(organizationId: string, conversationId: string, userIds: string[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const [conversation] = await database.select({ businessLineId: messagingChannels.businessLineId }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.organizationId, organizationId), eq(conversations.id, conversationId))).limit(1);
    if (!conversation) return new Set();

    const memberships = await database.select({ userId: authMember.userId, role: authMember.role }).from(authMember)
      .where(and(eq(authMember.organizationId, organizationId), inArray(authMember.userId, userIds)));
    const accessible = new Set(memberships.filter(({ role }) => hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES)).map(({ userId }) => userId));
    if (!conversation.businessLineId) return accessible;

    const lineMembers = await database.select({ userId: authMember.userId }).from(businessLineMembers)
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, conversation.businessLineId), eq(businessLines.status, BUSINESS_LINE_STATUS.active), inArray(authMember.userId, userIds)));
    for (const member of lineMembers) accessible.add(member.userId);
    return accessible;
  }

  async canAccessConversationLineInTransaction(transaction: InboxTransaction, organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<boolean> {
    if (isPlatformOrganizationContext) {
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
      return Boolean(conversation);
    }
    const [actor] = await transaction.select({ id: authMember.id, role: authMember.role }).from(authMember)
      .where(and(eq(authMember.organizationId, organizationId), eq(authMember.userId, userId))).for('share').limit(1);
    if (!actor) return false;
    if (hasOrganizationRole(actor.role, ORGANIZATION_MANAGEMENT_ROLES)) return true;

    const [channel] = await transaction.select({ businessLineId: messagingChannels.businessLineId }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
    if (!channel?.businessLineId) return false;
    const [line] = await transaction.select({ id: businessLines.id, status: businessLines.status }).from(businessLines)
      .where(and(eq(businessLines.id, channel.businessLineId), eq(businessLines.organizationId, organizationId))).for('share').limit(1);
    if (!line || line.status !== BUSINESS_LINE_STATUS.active) return false;
    const [lineMembership] = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, line.id), eq(businessLineMembers.memberId, actor.id))).for('share').limit(1);
    return Boolean(lineMembership);
  }
}
