import { Injectable } from '@nestjs/common';
import { and, eq, exists, isNull, ne, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { accounts, auditEvents, businessLineMembers, businessLines, conversations, leadContacts, leads, messagingChannels, people } from '../db/schema';
import { member as authMember } from '../db/auth-schema';
import { ConversationContactDetailsUpdateDto, ConversationContactReconcileDto, ConversationContactReconcileResultDto } from './inbox.dto';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { INBOX_CONTACT_RECONCILIATION_AUDIT_ACTION, INBOX_CONTACT_RECONCILIATION_RESULT } from './inbox.constants';
import { isUniqueViolation } from './inbox.repository.helpers';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';

class ContactReconciliationConflictError extends Error {}

@Injectable()
export class InboxConversationContactRepository {
  constructor(private readonly accessRepo: InboxConversationAccessRepository) {}

  async getContactBlockTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    if (!isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId)) return null;
    const [target] = await database.select({ conversationType: conversations.conversationType, provider: messagingChannels.provider, channelId: messagingChannels.id, instanceName: messagingChannels.providerChannelId, phone: people.phone, ciphertext: messagingChannels.credentialsCiphertext, iv: messagingChannels.credentialsIv, authTag: messagingChannels.credentialsAuthTag }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.organizationId, organizationId), eq(conversations.id, conversationId))).limit(1);
    return target ?? null;
  }

  async saveContactBlockState(input: { organizationId: string; conversationId: string; actorUserId: string; correlationId: string | null; blocked: boolean }): Promise<boolean> {
    return database.transaction(async (transaction) => {
      const now = new Date();
      const [conversation] = await transaction.update(conversations).set({ whatsappBlocked: input.blocked, ...(input.blocked ? { automationMode: 'paused' } : {}), updatedAt: now })
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.id, input.conversationId), eq(conversations.conversationType, 'direct'), eq(conversations.provider, 'evolution'))).returning({ id: conversations.id });
      if (!conversation) return false;
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: input.blocked ? 'inbox.whatsapp_contact_blocked' : 'inbox.whatsapp_contact_unblocked', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, afterState: { whatsappBlocked: input.blocked } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: now.toISOString() })})`);
      return true;
    });
  }

  async setConversationArchived(input: { organizationId: string; conversationId: string; userId: string; archived: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    if (!input.isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(input.organizationId, input.conversationId, input.userId)) return false;
    const now = new Date();
    const [updated] = await database.update(conversations).set({ providerArchived: input.archived, updatedAt: now })
      .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.id, input.conversationId))).returning({ id: conversations.id });
    if (!updated) return false;
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: now.toISOString() })})`);
    return true;
  }

  async setConversationPinned(input: { organizationId: string; conversationId: string; userId: string; pinned: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    if (!input.isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(input.organizationId, input.conversationId, input.userId)) return false;
    const now = new Date();
    const [updated] = await database.update(conversations).set({ providerPinned: input.pinned, updatedAt: now })
      .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.id, input.conversationId))).returning({ id: conversations.id });
    if (!updated) return false;
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: now.toISOString() })})`);
    return true;
  }

  async setConversationMuted(input: { organizationId: string; conversationId: string; userId: string; muted: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    if (!input.isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(input.organizationId, input.conversationId, input.userId)) return false;
    const now = new Date();
    const [updated] = await database.update(conversations).set({ isMuted: input.muted, updatedAt: now })
      .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.id, input.conversationId))).returning({ id: conversations.id });
    if (!updated) return false;
    await database.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId, occurredAt: now.toISOString() })})`);
    return true;
  }

  async reconcileContact(input: ConversationContactReconcileDto): Promise<ConversationContactReconcileResultDto | 'not_found' | 'missing_contact' | 'invalid_phone' | 'contact_shared_across_lines' | 'changed_concurrently'> {
    const phone = input.phone?.trim();
    const digits = phone?.replace(/\D/g, '') ?? '';
    if (phone && (!/^\+[1-9][0-9\s().-]*$/.test(phone) || digits.length < 8 || digits.length > 15)) return INBOX_CONTACT_RECONCILIATION_RESULT.invalidPhone;
    try {
      return await database.transaction(async (transaction) => {
        const [conversation] = await transaction.select({ id: conversations.id, personId: conversations.personId, accountId: conversations.accountId, ownerUserId: conversations.ownerUserId, businessLineId: messagingChannels.businessLineId, lineStatus: businessLines.status }).from(conversations)
          .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
          .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
          .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
        if (!conversation) return INBOX_CONTACT_RECONCILIATION_RESULT.notFound;
        if (!await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return INBOX_CONTACT_RECONCILIATION_RESULT.notFound;
        const [actor] = await transaction.select({ id: authMember.id, role: authMember.role }).from(authMember)
          .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, input.actorUserId))).limit(1);
        if (!actor || !conversation.businessLineId || conversation.lineStatus !== 'active') return INBOX_CONTACT_RECONCILIATION_RESULT.notFound;
        if (!hasOrganizationRole(actor.role, ORGANIZATION_MANAGEMENT_ROLES)) {
          const [lineMembership] = await transaction.select({ id: businessLineMembers.memberId }).from(businessLineMembers)
            .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
            .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, conversation.businessLineId), eq(businessLineMembers.memberId, actor.id), eq(businessLines.status, 'active'))).limit(1);
          if (!lineMembership) return INBOX_CONTACT_RECONCILIATION_RESULT.notFound;
        }
        if (!conversation.personId) return INBOX_CONTACT_RECONCILIATION_RESULT.missingContact;
        const [lead] = await transaction.select({ id: leads.id, accountId: leads.accountId, businessLineId: leads.businessLineId }).from(leads)
          .where(and(eq(leads.id, input.leadId), eq(leads.organizationId, input.organizationId))).for('update').limit(1);
        if (!lead || lead.businessLineId !== conversation.businessLineId) return INBOX_CONTACT_RECONCILIATION_RESULT.notFound;
        const [person] = await transaction.select({ id: people.id, name: people.name, phone: people.phone }).from(people)
          .where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).limit(1);
        if (!person) return INBOX_CONTACT_RECONCILIATION_RESULT.missingContact;
        const updatedName = input.name ?? person.name;
        const updatedPhone = phone ? digits : person.phone;
        if (updatedName !== person.name || updatedPhone !== person.phone) {
          const otherLineLead = exists(transaction.select({ id: leads.id }).from(leads)
            .where(and(eq(leads.organizationId, input.organizationId), eq(leads.personId, person.id), sql`${leads.businessLineId} <> ${conversation.businessLineId}`)));
          const otherLineContact = exists(transaction.select({ id: leadContacts.id }).from(leadContacts)
            .innerJoin(leads, and(eq(leads.id, leadContacts.leadId), eq(leads.organizationId, leadContacts.organizationId)))
            .where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.personId, person.id), sql`${leads.businessLineId} <> ${conversation.businessLineId}`)));
          const otherLineConversation = exists(transaction.select({ id: conversations.id }).from(conversations)
            .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
            .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, person.id), sql`${messagingChannels.businessLineId} <> ${conversation.businessLineId}`)));
          const [sharing] = await transaction.select({ isShared: sql<boolean>`${otherLineLead} or ${otherLineContact} or ${otherLineConversation}` })
            .from(people).where(and(eq(people.id, person.id), eq(people.organizationId, input.organizationId))).limit(1);
          if (sharing?.isShared) return INBOX_CONTACT_RECONCILIATION_RESULT.contactSharedAcrossLines;
        }
        if (updatedName !== person.name || updatedPhone !== person.phone) {
          const [updatedPerson] = await transaction.update(people).set({ name: updatedName, phone: updatedPhone, updatedAt: new Date() })
            .where(and(eq(people.id, person.id), eq(people.organizationId, input.organizationId), eq(people.name, person.name), person.phone === null ? isNull(people.phone) : eq(people.phone, person.phone)))
            .returning({ id: people.id });
          if (!updatedPerson) return INBOX_CONTACT_RECONCILIATION_RESULT.changedConcurrently;
        }
        await transaction.insert(leadContacts).values({ organizationId: input.organizationId, leadId: lead.id, personId: person.id, createdByUserId: input.actorUserId })
          .onConflictDoNothing({ target: [leadContacts.leadId, leadContacts.personId] });
        if (input.isPrimary) {
          await transaction.update(leadContacts).set({ isPrimary: false, updatedAt: new Date() }).where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.leadId, lead.id), eq(leadContacts.isPrimary, true)));
          await transaction.update(leadContacts).set({ isPrimary: true, updatedAt: new Date() }).where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.leadId, lead.id), eq(leadContacts.personId, person.id)));
          await transaction.update(leads).set({ personId: person.id, updatedAt: new Date() }).where(and(eq(leads.organizationId, input.organizationId), eq(leads.id, lead.id)));
        }
        if (input.isInterested) await transaction.update(leadContacts).set({ isInterested: true, updatedAt: new Date() }).where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.leadId, lead.id), eq(leadContacts.personId, person.id)));
        const [updatedConversation] = await transaction.update(conversations).set({ accountId: lead.accountId, updatedAt: new Date() })
          .where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId), conversation.personId === null ? isNull(conversations.personId) : eq(conversations.personId, conversation.personId), conversation.accountId === null ? isNull(conversations.accountId) : eq(conversations.accountId, conversation.accountId), conversation.ownerUserId === null ? isNull(conversations.ownerUserId) : eq(conversations.ownerUserId, conversation.ownerUserId)))
          .returning({ id: conversations.id });
        if (!updatedConversation) throw new ContactReconciliationConflictError();
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: INBOX_CONTACT_RECONCILIATION_AUDIT_ACTION, entityType: 'conversation', entityId: conversation.id, correlationId: input.correlationId, beforeState: { personId: person.id, hasPhone: Boolean(person.phone) }, afterState: { leadId: lead.id, personId: person.id, hasPhone: Boolean(updatedPhone), isPrimary: input.isPrimary, isInterested: input.isInterested } });
        const [account] = await transaction.select({ name: accounts.name }).from(accounts).where(and(eq(accounts.id, lead.accountId), eq(accounts.organizationId, input.organizationId))).limit(1);
        return new ConversationContactReconcileResultDto(conversation.id, lead.id, account?.name ?? '', updatedName, updatedPhone);
      });
    } catch (error) {
      if (error instanceof ContactReconciliationConflictError || isUniqueViolation(error)) return INBOX_CONTACT_RECONCILIATION_RESULT.changedConcurrently;
      throw error;
    }
  }

  async updateContactDetails(input: ConversationContactDetailsUpdateDto): Promise<{ conversationId: string; name: string; email: string | null } | 'not_found' | 'missing_contact' | { outcome: 'contact_shared_across_lines'; businessLineNames: string[] }> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ personId: conversations.personId, ownerUserId: conversations.ownerUserId })
        .from(conversations).where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update').limit(1);
      if (!conversation || !await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!conversation.personId) return 'missing_contact';
      const [currentPerson] = await transaction.select({ id: people.id, name: people.name, email: people.email }).from(people)
        .where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).limit(1);
      if (!currentPerson) return 'missing_contact';
      const [conversationLine] = await transaction.select({ businessLineId: messagingChannels.businessLineId }).from(conversations)
        .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).limit(1);
      if (conversationLine?.businessLineId) {
        const otherLineLead = exists(transaction.select({ id: leads.id }).from(leads)
          .where(and(eq(leads.organizationId, input.organizationId), eq(leads.personId, currentPerson.id), sql`${leads.businessLineId} <> ${conversationLine.businessLineId}`)));
        const otherLineContact = exists(transaction.select({ id: leadContacts.id }).from(leadContacts)
          .innerJoin(leads, and(eq(leads.id, leadContacts.leadId), eq(leads.organizationId, leadContacts.organizationId)))
          .where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.personId, currentPerson.id), sql`${leads.businessLineId} <> ${conversationLine.businessLineId}`)));
        const otherLineConversation = exists(transaction.select({ id: conversations.id }).from(conversations)
          .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
          .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, currentPerson.id), sql`${messagingChannels.businessLineId} <> ${conversationLine.businessLineId}`)));
        const [sharing] = await transaction.select({ isShared: sql<boolean>`${otherLineLead} or ${otherLineContact} or ${otherLineConversation}` })
          .from(people).where(and(eq(people.id, currentPerson.id), eq(people.organizationId, input.organizationId))).limit(1);
        if (sharing?.isShared) {
          const otherLineRows = await transaction.selectDistinct({ name: businessLines.name })
            .from(businessLines)
            .where(and(
              eq(businessLines.organizationId, input.organizationId),
              ne(businessLines.id, conversationLine.businessLineId!),
              or(
                exists(transaction.select({ id: leads.id }).from(leads)
                  .where(and(eq(leads.organizationId, input.organizationId), eq(leads.personId, currentPerson.id), eq(leads.businessLineId, businessLines.id)))),
                exists(transaction.select({ id: leadContacts.id }).from(leadContacts)
                  .innerJoin(leads, and(eq(leads.id, leadContacts.leadId), eq(leads.organizationId, leadContacts.organizationId)))
                  .where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.personId, currentPerson.id), eq(leads.businessLineId, businessLines.id)))),
                exists(transaction.select({ id: conversations.id }).from(conversations)
                  .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
                  .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.personId, currentPerson.id), eq(messagingChannels.businessLineId, businessLines.id))))
              )
            ));
          return { outcome: 'contact_shared_across_lines', businessLineNames: otherLineRows.map((r) => r.name) };
        }
      }
      const [updatedPerson] = await transaction.update(people).set({ name: input.name, email: input.email, updatedAt: new Date() })
        .where(and(eq(people.id, conversation.personId), eq(people.organizationId, input.organizationId))).returning({ id: people.id, name: people.name, email: people.email });
      if (!updatedPerson) return 'missing_contact';
      await transaction.update(conversations).set({ updatedAt: new Date() })
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'inbox.contact_details_updated', entityType: 'conversation', entityId: input.conversationId, correlationId: input.correlationId, beforeState: { personId: currentPerson.id, name: currentPerson.name, hasEmail: Boolean(currentPerson.email) }, afterState: { personId: updatedPerson.id, name: updatedPerson.name, hasEmail: Boolean(updatedPerson.email) } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: input.conversationId })})`);
      return { conversationId: input.conversationId, name: updatedPerson.name, email: updatedPerson.email };
    });
  }
}
