import { Injectable } from '@nestjs/common';
import { and, asc, eq, exists, inArray, not, or, sql } from 'drizzle-orm';
import { database } from '../db';
import { accountPeople, accounts, agentSettings, assistantProfiles, auditEvents, businessLineMembers, businessLines, conversationGroupParticipants, conversations, leadContacts, leadStatusHistory, leads, messagingChannels, opportunities, opportunityConversationContexts, opportunityStageHistory, outboxEvents, people, pipelineStages, tasks } from '../db/schema';
import { member as authMember, user as authUser } from '../db/auth-schema';
import { channelOperationModeSchema } from '../channels/channels.dto';
import { ConversationFollowUpCreateDto, ConversationOpportunityCreateDto, StartLeadConversationRepositoryDto, StartedLeadConversationDto } from './inbox.dto';
import { BUSINESS_LINE_STATUS } from '../business-lines/business-lines.constants';
import { findLineDefaultPipelineId } from '../opportunities/line-default-pipeline';
import { CONTACT_OUTREACH_DECISION, LEAD_STATUS } from '../leads/constants';
import { CHANNEL_PROVIDER, CHANNEL_SEND_BLOCKED_CONNECTION_STATUSES } from '../channels/channels.constants';
import { INBOX_ACTIVE_CONVERSATION_STATUSES } from './inbox.constants';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';
import { selectAssistantReplyProfileId } from '../agents/assistant-profile-routing';
import { ASSISTANT_REPLY_CONTEXT } from '../agents/agents.constants';
import { isBrazilianLandline, normalizeBrazilianPhone } from './phone-utils';
import { isNull } from 'drizzle-orm';
import { conversationAssigneeRoleValues } from './inbox.repository.helpers';
import { ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';

@Injectable()
export class InboxConversationGroupRepository {
  constructor(private readonly accessRepo: InboxConversationAccessRepository) {}

  async getGroupParticipantsTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    const canRead = isPlatformOrganizationContext
      ? Boolean((await database.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1))[0])
      : await this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId);
    if (!canRead) return null;
    const [target] = await database.select({ provider: conversations.provider, conversationType: conversations.conversationType, groupJid: conversations.providerRecipientId,
      channelId: messagingChannels.id, providerChannelId: messagingChannels.providerChannelId, credentialsCiphertext: messagingChannels.credentialsCiphertext,
      credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag })
      .from(conversations).innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
    return target?.conversationType === 'group' && target.groupJid && target.credentialsCiphertext && target.credentialsIv && target.credentialsAuthTag ? target : null;
  }

  async getTypingPresenceTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    if (!isPlatformOrganizationContext && !await this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId)) return null;
    const [target] = await database.select({
      ownerUserId: conversations.ownerUserId, automationMode: conversations.automationMode, status: conversations.status,
      conversationType: conversations.conversationType, groupJid: conversations.providerRecipientId,
      channelId: conversations.channelId, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId,
      channelActive: messagingChannels.isActive, connectionStatus: messagingChannels.connectionStatus,
      recipientPhone: people.phone, credentialsCiphertext: messagingChannels.credentialsCiphertext,
      credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag,
    }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId))).limit(1);
    if (!target || target.ownerUserId !== userId || target.automationMode !== 'human' || !INBOX_ACTIVE_CONVERSATION_STATUSES.some((status) => status === target.status) || !target.channelId || !target.channelActive || !target.providerChannelId || !target.credentialsCiphertext || !target.credentialsIv || !target.credentialsAuthTag) return null;
    const recipient = target.conversationType === 'group' ? target.groupJid ?? '' : normalizeBrazilianPhone((target.recipientPhone ?? '').replace(/\D/g, ''));
    if (target.conversationType === 'group' ? !recipient.endsWith('@g.us') : recipient.length < 8 || recipient.length > 15 || recipient.startsWith('0')) return null;
    return { channelId: target.channelId, provider: target.provider, providerChannelId: target.providerChannelId, recipientPhone: recipient, credentials: { ciphertext: target.credentialsCiphertext, iv: target.credentialsIv, authTag: target.credentialsAuthTag } };
  }

  async syncGroupParticipantsSnapshot(input: { organizationId: string; conversationId: string; provider: string; participants: Array<{ id: string; phone: string | null; name: string | null; isAdmin: boolean }> }) {
    await database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId), eq(conversations.conversationType, 'group'), eq(conversations.provider, input.provider))).for('update').limit(1);
      if (!conversation) return;
      await transaction.update(conversationGroupParticipants).set({ isPresent: false, updatedAt: new Date() })
        .where(and(eq(conversationGroupParticipants.organizationId, input.organizationId), eq(conversationGroupParticipants.conversationId, input.conversationId), eq(conversationGroupParticipants.provider, input.provider)));
      const validParticipants = input.participants.slice(0, 1000).filter((p) => p.id && p.id.length <= 250);
      if (validParticipants.length > 0) {
        await transaction.insert(conversationGroupParticipants).values(
          validParticipants.map((participant) => ({
            organizationId: input.organizationId, conversationId: input.conversationId, provider: input.provider,
            externalParticipantId: participant.id, phone: participant.phone, displayName: participant.name,
            isAdmin: participant.isAdmin, isPresent: true, updatedAt: new Date(),
          })),
        ).onConflictDoUpdate({
          target: [conversationGroupParticipants.organizationId, conversationGroupParticipants.conversationId, conversationGroupParticipants.provider, conversationGroupParticipants.externalParticipantId],
          set: { phone: sql`excluded.phone`, displayName: sql`excluded.display_name`, isAdmin: sql`excluded.is_admin`, isPresent: true, updatedAt: new Date() },
        });
      }
    });
    return this.listStoredGroupParticipants(input.organizationId, input.conversationId, input.provider);
  }

  listStoredGroupParticipants(organizationId: string, conversationId: string, provider: string) {
    return database.select({ id: conversationGroupParticipants.externalParticipantId, phone: conversationGroupParticipants.phone, name: conversationGroupParticipants.displayName, isAdmin: conversationGroupParticipants.isAdmin })
      .from(conversationGroupParticipants)
      .where(and(eq(conversationGroupParticipants.organizationId, organizationId), eq(conversationGroupParticipants.conversationId, conversationId), eq(conversationGroupParticipants.provider, provider), eq(conversationGroupParticipants.isPresent, true)))
      .orderBy(asc(conversationGroupParticipants.displayName), asc(conversationGroupParticipants.externalParticipantId));
  }

  async startFromLead(input: StartLeadConversationRepositoryDto): Promise<StartedLeadConversationDto | { readonly code: 'conversation_owned'; readonly ownerName: string | null } | 'not_found' | 'not_ready' | 'outreach_permission_required' | 'outreach_blocked' | 'channel_unavailable' | 'recipient_landline' | 'forbidden'> {
    return database.transaction(async (transaction) => {
      const [target] = await transaction.select({ leadId: leads.id, assignedToUserId: leads.assignedToUserId, accountId: accounts.id, accountName: accounts.name, personId: people.id, personName: people.name, phone: people.phone, leadContactId: leadContacts.id, businessLineId: leads.businessLineId, leadStatus: leads.status, outreachDecision: leadContacts.outreachDecision })
        .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .innerJoin(leadContacts, and(eq(leadContacts.organizationId, leads.organizationId), eq(leadContacts.leadId, leads.id), input.input.leadContactId ? eq(leadContacts.id, input.input.leadContactId) : eq(leadContacts.isPrimary, true)))
        .innerJoin(people, and(eq(people.id, leadContacts.personId), eq(people.organizationId, leads.organizationId)))
        .where(and(eq(leads.organizationId, input.organizationId), eq(leads.id, input.input.leadId))).for('update', { of: leads }).limit(1);
      if (!target) return 'not_found';
      if (target.outreachDecision === CONTACT_OUTREACH_DECISION.blocked) return 'outreach_blocked';
      if (!target.businessLineId) return 'channel_unavailable';
      if (!input.canManageAll) {
        const [membership] = await transaction.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
          .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
          .where(and(eq(businessLineMembers.organizationId, input.organizationId), eq(businessLineMembers.businessLineId, target.businessLineId), eq(authMember.userId, input.actorUserId))).limit(1);
        if (!membership) return 'forbidden';
      }
      const [channel] = await transaction.select({ id: messagingChannels.id, provider: messagingChannels.provider, providerChannelId: messagingChannels.providerChannelId, businessLineId: messagingChannels.businessLineId, displayName: messagingChannels.displayName, isActive: messagingChannels.isActive, operationMode: messagingChannels.operationMode, connectionStatus: messagingChannels.connectionStatus, credentialsCiphertext: messagingChannels.credentialsCiphertext, credentialsIv: messagingChannels.credentialsIv, credentialsAuthTag: messagingChannels.credentialsAuthTag, lineStatus: businessLines.status, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId, outboundReplyAssistantProfileId: messagingChannels.outboundReplyAssistantProfileId }).from(messagingChannels)
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(messagingChannels.organizationId, input.organizationId), eq(messagingChannels.id, input.input.channelId), eq(messagingChannels.businessLineId, target.businessLineId))).limit(1);
      if (!channel || channel.provider !== CHANNEL_PROVIDER.evolution || !channel.isActive || channel.lineStatus !== BUSINESS_LINE_STATUS.active || !['outbound', 'hybrid'].includes(channel.operationMode) || !channel.credentialsCiphertext || !channel.credentialsIv || !channel.credentialsAuthTag || CHANNEL_SEND_BLOCKED_CONNECTION_STATUSES.some((status) => status === channel.connectionStatus)) return 'channel_unavailable';
      const phoneDigits = normalizeBrazilianPhone(target.phone?.replace(/\D/g, '') ?? '');
      if (isBrazilianLandline(phoneDigits)) return 'recipient_landline';
      if (phoneDigits.length < 8 || phoneDigits.length > 15) return 'not_found';
      if (target.leadStatus !== LEAD_STATUS.new && target.leadStatus !== LEAD_STATUS.ready && target.leadStatus !== LEAD_STATUS.queued && target.leadStatus !== LEAD_STATUS.contacting) return 'not_ready';
      const externalConversationId = `${channel.id}:${phoneDigits}`;
      const [existing] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, ownerName: authUser.name, automationMode: conversations.automationMode }).from(conversations)
        .leftJoin(authUser, eq(authUser.id, conversations.ownerUserId))
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.provider, CHANNEL_PROVIDER.evolution), eq(conversations.externalConversationId, externalConversationId))).for('update').limit(1);
      if (existing?.ownerUserId && existing.ownerUserId !== input.actorUserId) return { code: 'conversation_owned', ownerName: existing.ownerName };
      const [pendingOutreach] = await transaction.select({ id: outboxEvents.id }).from(outboxEvents)
        .innerJoin(leads, and(eq(leads.organizationId, outboxEvents.organizationId), sql`${outboxEvents.payload}->>'leadId' = ${leads.id}::text`))
        .where(and(eq(leads.organizationId, input.organizationId), eq(leads.id, target.leadId), eq(outboxEvents.eventType, 'campaign.initial_outreach_requested'), inArray(outboxEvents.status, ['pending', 'processing']))).limit(1);
      if (pendingOutreach) return 'not_ready';
      if (target.leadStatus === LEAD_STATUS.ready) {
        await transaction.update(leads).set({ status: LEAD_STATUS.contacting, updatedAt: new Date() }).where(and(eq(leads.organizationId, input.organizationId), eq(leads.id, target.leadId), eq(leads.status, LEAD_STATUS.ready)));
        await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: target.leadId, fromStatus: LEAD_STATUS.ready, toStatus: LEAD_STATUS.contacting, changedByUserId: input.actorUserId });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'lead.status_changed', entityType: 'lead', entityId: target.leadId, correlationId: null, reason: 'Conversation started from the lead queue.', beforeState: { status: LEAD_STATUS.ready }, afterState: { status: LEAD_STATUS.contacting } });
      }
      let conversationId = existing?.id;
      let conversationCreated = false;
      if (!conversationId) {
        const [conversation] = await transaction.insert(conversations).values({ organizationId: input.organizationId, provider: CHANNEL_PROVIDER.evolution, externalConversationId, conversationType: 'direct', origin: 'inbox', displayName: target.personName ?? target.accountName, providerRecipientId: phoneDigits, channelId: channel.id, accountId: target.accountId, personId: target.personId, leadId: target.leadId, ownerUserId: input.actorUserId, automationMode: 'human', status: 'open' })
          .onConflictDoNothing({ target: [conversations.organizationId, conversations.provider, conversations.externalConversationId] }).returning({ id: conversations.id });
        conversationId = conversation?.id;
        conversationCreated = Boolean(conversation);
        if (!conversationId) {
          const [racedConversation] = await transaction.select({ id: conversations.id, ownerUserId: conversations.ownerUserId, ownerName: authUser.name, automationMode: conversations.automationMode }).from(conversations)
            .leftJoin(authUser, eq(authUser.id, conversations.ownerUserId))
            .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.provider, CHANNEL_PROVIDER.evolution), eq(conversations.externalConversationId, externalConversationId))).for('update').limit(1);
          if (!racedConversation) return 'not_found';
          if (racedConversation.ownerUserId && racedConversation.ownerUserId !== input.actorUserId) return { code: 'conversation_owned', ownerName: racedConversation.ownerName };
          conversationId = racedConversation.id;
          if (racedConversation.ownerUserId !== input.actorUserId || racedConversation.automationMode !== 'human') {
            await transaction.update(conversations).set({ ownerUserId: input.actorUserId, automationMode: 'human', updatedAt: new Date() }).where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, input.organizationId)));
            await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.claimed', entityType: 'conversation', entityId: conversationId, correlationId: null, beforeState: { ownerUserId: racedConversation.ownerUserId, automationMode: racedConversation.automationMode }, afterState: { ownerUserId: input.actorUserId, automationMode: 'human' } });
          }
        }
      } else if (existing && (!existing.ownerUserId || existing.automationMode !== 'human')) {
        await transaction.update(conversations).set({ ownerUserId: input.actorUserId, automationMode: 'human', updatedAt: new Date() }).where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, input.organizationId)));
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.claimed', entityType: 'conversation', entityId: conversationId, correlationId: null, beforeState: { ownerUserId: existing.ownerUserId, automationMode: existing.automationMode }, afterState: { ownerUserId: input.actorUserId, automationMode: 'human' } });
      }
      if (!conversationId) return 'not_found';
      if (target.assignedToUserId === null) {
        await transaction.update(leads).set({ assignedToUserId: input.actorUserId, updatedAt: new Date() }).where(and(eq(leads.id, target.leadId), eq(leads.organizationId, input.organizationId), isNull(leads.assignedToUserId)));
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'lead.assigned', entityType: 'lead', entityId: target.leadId, correlationId: null, afterState: { assignedToUserId: input.actorUserId, source: 'manual_first_message' } });
      }
      if (conversationCreated) await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'conversation.started_from_lead', entityType: 'conversation', entityId: conversationId, correlationId: null, afterState: { leadId: target.leadId, channelId: channel.id, ownerUserId: input.actorUserId } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId, occurredAt: new Date().toISOString() })})`);
      return new StartedLeadConversationDto(conversationId, false);
    });
  }

  async createConversationFollowUp(input: ConversationFollowUpCreateDto): Promise<{ taskId: string; leadId: string; created: boolean } | 'not_found' | 'lead_unavailable' | 'lead_selection_required' | 'assignee_unavailable'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, personId: conversations.personId, personName: people.name, personPhone: people.phone, accountId: conversations.accountId, leadId: conversations.leadId, businessLineId: messagingChannels.businessLineId, lineStatus: businessLines.status })
        .from(conversations).innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update', { of: conversations }).limit(1);
      if (!conversation || !await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!conversation.businessLineId || conversation.lineStatus !== BUSINESS_LINE_STATUS.active) return 'not_found';
      if (!conversation.leadId && !conversation.personId) return 'not_found';
      const [previousRequest] = await transaction.select({ entityId: auditEvents.entityId }).from(auditEvents)
        .where(and(eq(auditEvents.organizationId, input.organizationId), eq(auditEvents.actorUserId, input.actorUserId), eq(auditEvents.action, 'task.created'), eq(auditEvents.entityType, 'task'), sql`${auditEvents.afterState}->>'requestKey' = ${input.input.requestKey}`, sql`${auditEvents.afterState}->>'conversationId' = ${conversation.id}`)).limit(1);
      if (previousRequest?.entityId) {
        const [existingTask] = await transaction.select({ leadId: tasks.leadId }).from(tasks).where(and(eq(tasks.id, previousRequest.entityId), eq(tasks.organizationId, input.organizationId))).limit(1);
        if (existingTask) return { taskId: previousRequest.entityId, leadId: existingTask.leadId, created: false };
      }
      let lead: { id: string; assignedToUserId: string | null } | undefined;
      let leadCreated = false;
      if (conversation.leadId) {
        const [pinnedLead] = await transaction.select({ id: leads.id, assignedToUserId: leads.assignedToUserId }).from(leads)
          .where(and(eq(leads.id, conversation.leadId), eq(leads.organizationId, input.organizationId))).for('update').limit(1);
        if (!pinnedLead) return 'lead_unavailable';
        lead = pinnedLead;
      } else {
        const { personId } = conversation;
        if (!personId) return 'not_found';
        const contactLink = exists(transaction.select({ id: leadContacts.id }).from(leadContacts).where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.personId, personId))));
        const matchingLeads = await transaction.select({ id: leads.id, assignedToUserId: leads.assignedToUserId }).from(leads)
          .where(and(eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, conversation.businessLineId), or(eq(leads.personId, personId), contactLink))).for('update').limit(2);
        if (matchingLeads.length > 1) return 'lead_selection_required';
        lead = matchingLeads[0];
      }
      if (!lead && conversation.personId) {
        const accountName = `Empresa a identificar · ${conversation.personName?.trim() || conversation.personPhone || conversation.id.slice(0, 8)}`;
        let account: { id: string } | undefined;
        if (conversation.accountId) {
          [account] = await transaction.select({ id: accounts.id }).from(accounts)
            .where(and(eq(accounts.id, conversation.accountId), eq(accounts.organizationId, input.organizationId))).limit(1);
        }
        if (!account) {
          [account] = await transaction.insert(accounts).values({ organizationId: input.organizationId, name: accountName }).returning({ id: accounts.id });
        }
        if (!account) return 'lead_unavailable';
        const [createdLead] = await transaction.insert(leads).values({
          organizationId: input.organizationId,
          businessLineId: conversation.businessLineId,
          accountId: account.id,
          personId: conversation.personId,
          createdByUserId: input.actorUserId,
          assignedToUserId: input.actorUserId,
          source: 'whatsapp',
          status: 'new',
        }).returning({ id: leads.id });
        if (!createdLead) return 'lead_unavailable';
        await transaction.insert(leadContacts).values({ organizationId: input.organizationId, leadId: createdLead.id, personId: conversation.personId, isPrimary: true, createdByUserId: input.actorUserId });
        await transaction.insert(accountPeople).values({ organizationId: input.organizationId, accountId: account.id, personId: conversation.personId, createdByUserId: input.actorUserId }).onConflictDoNothing();
        await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: createdLead.id, fromStatus: null, toStatus: 'new', changedByUserId: input.actorUserId });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'lead.created', entityType: 'lead', entityId: createdLead.id, correlationId: input.correlationId, afterState: { status: 'new', source: 'whatsapp', createdFromConversation: conversation.id, companyIdentified: false } });
        await transaction.update(conversations).set({ accountId: account.id, leadId: createdLead.id, updatedAt: new Date() })
          .where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
        lead = { id: createdLead.id, assignedToUserId: input.actorUserId };
        leadCreated = true;
      }
      if (!lead) return 'lead_unavailable';
      const assigneeUserId = input.input.assignedToUserId ?? input.actorUserId;
      if (input.input.assignedToUserId) {
        const managementRoleValues = sql.join(ORGANIZATION_MANAGEMENT_ROLES.map((role) => sql`${role}`), sql`, `);
        const [eligibleAssignee] = await transaction.select({ id: authMember.userId }).from(authMember)
          .leftJoin(businessLineMembers, and(eq(businessLineMembers.memberId, authMember.id), eq(businessLineMembers.organizationId, authMember.organizationId), eq(businessLineMembers.businessLineId, conversation.businessLineId)))
          .where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, assigneeUserId), sql`string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${conversationAssigneeRoleValues}]::text[]`, sql`(${businessLineMembers.memberId} is not null or string_to_array(replace(${authMember.role}, ' ', ''), ',') && ARRAY[${managementRoleValues}]::text[])`)).limit(1);
        if (!eligibleAssignee) return 'assignee_unavailable';
      }
      const dueAt = new Date(input.input.dueAt);
      const now = new Date();
      const [task] = await transaction.insert(tasks).values({ organizationId: input.organizationId, leadId: lead.id, sourceConversationId: conversation.id, conversationSummary: input.input.conversationSummary?.trim() || null, type: 'follow_up', createdByUserId: input.actorUserId, assignedToUserId: assigneeUserId, title: input.input.title, dueAt }).returning({ id: tasks.id });
      await transaction.update(leads).set({ nextActionAt: sql`least(coalesce(${leads.nextActionAt}, ${dueAt}), ${dueAt})`, updatedAt: now }).where(and(eq(leads.id, lead.id), eq(leads.organizationId, input.organizationId)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'task.created', entityType: 'task', entityId: task.id, correlationId: input.correlationId, afterState: { leadId: lead.id, conversationId: conversation.id, requestKey: input.input.requestKey, source: 'inbox_follow_up', dueAt: dueAt.toISOString(), assignedToUserId: assigneeUserId, leadCreated } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: now.toISOString() })})`);
      return { taskId: task.id, leadId: lead.id, created: true };
    });
  }

  async createOpportunityFromConversation(input: ConversationOpportunityCreateDto): Promise<{ opportunityId: string | null; taskId: string; leadId: string; leadCreated: boolean; created: boolean } | 'not_found' | 'not_owner' | 'lead_unavailable' | 'lead_selection_required' | 'conversation_linked_elsewhere' | 'business_line_pipeline_unavailable'> {
    return database.transaction(async (transaction) => {
      const [conversation] = await transaction.select({ id: conversations.id, accountId: conversations.accountId, personId: conversations.personId, leadId: conversations.leadId, opportunityId: conversations.opportunityId, ownerUserId: conversations.ownerUserId, businessLineId: messagingChannels.businessLineId, lineStatus: businessLines.status, personName: people.name, personPhone: people.phone })
        .from(conversations).innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
        .leftJoin(people, and(eq(people.id, conversations.personId), eq(people.organizationId, conversations.organizationId)))
        .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
        .where(and(eq(conversations.id, input.conversationId), eq(conversations.organizationId, input.organizationId))).for('update', { of: conversations }).limit(1);
      if (!conversation || !await this.accessRepo.canAccessConversationLineInTransaction(transaction, input.organizationId, input.conversationId, input.actorUserId, input.isPlatformOrganizationContext)) return 'not_found';
      if (!input.isPlatformOrganizationContext && conversation.ownerUserId !== input.actorUserId) return 'not_owner';
      if (!conversation.businessLineId || conversation.lineStatus !== 'active' || !conversation.personId) return 'not_found';
      const [previousRequest] = await transaction.select({ entityId: auditEvents.entityId, afterState: auditEvents.afterState }).from(auditEvents)
        .where(and(eq(auditEvents.organizationId, input.organizationId), eq(auditEvents.actorUserId, input.actorUserId), eq(auditEvents.action, 'task.created'), eq(auditEvents.entityType, 'task'), sql`${auditEvents.afterState}->>'requestKey' = ${input.input.requestKey}`, sql`${auditEvents.afterState}->>'conversationId' = ${conversation.id}`)).limit(1);
      if (previousRequest) {
        const state = previousRequest.afterState as Record<string, unknown>;
        if (typeof previousRequest.entityId === 'string' && typeof state.leadId === 'string') return { taskId: previousRequest.entityId, leadId: state.leadId, opportunityId: typeof state.opportunityId === 'string' ? state.opportunityId : null, leadCreated: state.leadCreated === true, created: state.created === true };
      }
      const pipelineId = input.input.createOpportunity ? await findLineDefaultPipelineId(transaction, input.organizationId, conversation.businessLineId) : null;
      if (input.input.createOpportunity && !pipelineId) return 'business_line_pipeline_unavailable';
      let resolvedStage: { stage: (typeof pipelineStages.stage._.data) | null; key: string } | undefined;
      if (pipelineId && input.input.createOpportunity) {
        if (input.input.pipelineStageKey) {
          [resolvedStage] = await transaction.select({ stage: pipelineStages.stage, key: pipelineStages.key }).from(pipelineStages)
            .where(and(eq(pipelineStages.organizationId, input.organizationId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.key, input.input.pipelineStageKey), eq(pipelineStages.isActive, true), not(inArray(pipelineStages.stage, ['won', 'lost'])))).limit(1);
        }
        if (!resolvedStage) {
          [resolvedStage] = await transaction.select({ stage: pipelineStages.stage, key: pipelineStages.key }).from(pipelineStages)
            .where(and(eq(pipelineStages.organizationId, input.organizationId), eq(pipelineStages.pipelineId, pipelineId), eq(pipelineStages.isActive, true), not(inArray(pipelineStages.stage, ['won', 'lost'])))).orderBy(asc(pipelineStages.position)).limit(1);
        }
      }
      let lead: { id: string; accountId: string; personId: string | null; businessLineId: string | null; accountName: string; contactName: string | null; studentCount: number | null; employeeCount: number | null } | undefined;
      let leadCreated = false;
      const resolvedLeadId = input.input.leadId ?? conversation.leadId;
      if (resolvedLeadId) {
        [lead] = await transaction.select({ id: leads.id, accountId: leads.accountId, personId: leads.personId, businessLineId: leads.businessLineId, accountName: accounts.name, contactName: people.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount })
          .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
          .leftJoin(people, and(eq(people.id, leads.personId), eq(people.organizationId, leads.organizationId)))
          .where(and(eq(leads.id, resolvedLeadId), eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, conversation.businessLineId))).for('update', { of: leads }).limit(1);
        if (!lead) return 'lead_unavailable';
      } else if (conversation.personId) {
        const contactLink = exists(transaction.select({ id: leadContacts.id }).from(leadContacts).where(and(eq(leadContacts.organizationId, input.organizationId), eq(leadContacts.leadId, leads.id), eq(leadContacts.personId, conversation.personId))));
        const matchingLeads = await transaction.select({ id: leads.id, accountId: leads.accountId, personId: leads.personId, businessLineId: leads.businessLineId, accountName: accounts.name, contactName: people.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount })
          .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
          .leftJoin(people, and(eq(people.id, leads.personId), eq(people.organizationId, leads.organizationId)))
          .where(and(eq(leads.organizationId, input.organizationId), eq(leads.businessLineId, conversation.businessLineId), or(eq(leads.personId, conversation.personId), contactLink))).for('update', { of: leads }).limit(2);
        if (matchingLeads.length > 1) return 'lead_selection_required';
        lead = matchingLeads[0];
      }
      if (!lead && conversation.personId) {
        const companyName = input.input.companyName?.trim() || `Empresa a identificar · ${conversation.personName?.trim() || conversation.personPhone || conversation.id.slice(0, 8)}`;
        const [linkedAccount] = conversation.accountId ? await transaction.select({ id: accounts.id, name: accounts.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount }).from(accounts).where(and(eq(accounts.id, conversation.accountId), eq(accounts.organizationId, input.organizationId))).limit(1) : [];
        let account = linkedAccount;
        if (!account) [account] = await transaction.insert(accounts).values({ organizationId: input.organizationId, name: companyName }).returning({ id: accounts.id, name: accounts.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount });
        if (!account) return 'lead_unavailable';
        const [newLead] = await transaction.insert(leads).values({ organizationId: input.organizationId, businessLineId: conversation.businessLineId, accountId: account.id, personId: conversation.personId, createdByUserId: input.actorUserId, assignedToUserId: input.actorUserId, source: 'whatsapp', status: 'new', nextActionAt: new Date(input.input.nextActionAt) }).returning({ id: leads.id });
        await transaction.insert(leadContacts).values({ organizationId: input.organizationId, leadId: newLead.id, personId: conversation.personId, isPrimary: true, createdByUserId: input.actorUserId });
        await transaction.insert(accountPeople).values({ organizationId: input.organizationId, accountId: account.id, personId: conversation.personId, createdByUserId: input.actorUserId }).onConflictDoNothing();
        await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: newLead.id, fromStatus: null, toStatus: 'new', changedByUserId: input.actorUserId });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'lead.created', entityType: 'lead', entityId: newLead.id, correlationId: input.correlationId, afterState: { status: 'new', source: 'whatsapp', createdFromConversation: conversation.id, companyIdentified: Boolean(input.input.companyName?.trim()) } });
        lead = { id: newLead.id, accountId: account.id, personId: conversation.personId, businessLineId: conversation.businessLineId, accountName: account.name, contactName: conversation.personName, studentCount: account.studentCount, employeeCount: account.employeeCount };
        leadCreated = true;
      }
      if (!lead) return 'lead_unavailable';
      if (!lead.personId) {
        await transaction.update(leads).set({ personId: conversation.personId, updatedAt: new Date() }).where(and(eq(leads.id, lead.id), eq(leads.organizationId, input.organizationId)));
        await transaction.insert(leadContacts).values({ organizationId: input.organizationId, leadId: lead.id, personId: conversation.personId, isPrimary: true, createdByUserId: input.actorUserId }).onConflictDoNothing();
        lead.personId = conversation.personId;
      }
      await transaction.insert(leadContacts).values({ organizationId: input.organizationId, leadId: lead.id, personId: conversation.personId, isPrimary: false, createdByUserId: input.actorUserId }).onConflictDoNothing();
      await transaction.insert(accountPeople).values({ organizationId: input.organizationId, accountId: lead.accountId, personId: conversation.personId, createdByUserId: input.actorUserId }).onConflictDoNothing();
      if (conversation.opportunityId) {
        const [linked] = await transaction.select({ leadId: opportunities.leadId }).from(opportunities).where(and(eq(opportunities.id, conversation.opportunityId), eq(opportunities.organizationId, input.organizationId))).limit(1);
        if (!linked || linked.leadId !== lead.id) return 'conversation_linked_elsewhere';
      }
      const now = new Date();
      const dueAt = new Date(input.input.nextActionAt);
      const [task] = await transaction.insert(tasks).values({ organizationId: input.organizationId, leadId: lead.id, sourceConversationId: conversation.id, conversationSummary: input.input.summary.trim() || null, type: 'follow_up', createdByUserId: input.actorUserId, assignedToUserId: input.actorUserId, title: input.input.nextAction, dueAt }).returning({ id: tasks.id });
      const [existing] = input.input.createOpportunity ? await transaction.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.organizationId, input.organizationId), eq(opportunities.leadId, lead.id))).for('update').limit(1) : [];
      let opportunityId = conversation.opportunityId ?? existing?.id;
      const created = input.input.createOpportunity && !opportunityId;
      if (input.input.createOpportunity && !opportunityId) {
        const stageValue = (resolvedStage?.stage ?? 'qualification') as typeof pipelineStages.stage._.data;
        const stageCustomKey = stageValue === 'custom' ? resolvedStage!.key : null;
        const [opportunity] = await transaction.insert(opportunities).values({ organizationId: input.organizationId, leadId: lead.id, accountId: lead.accountId, primaryPersonId: conversation.personId, pipelineId: pipelineId ?? undefined, createdByType: 'human', studentCountSnapshot: lead.studentCount, employeeCountSnapshot: lead.employeeCount, name: `${lead.accountName} — ${input.input.summary.slice(0, 120)}`, stage: stageValue, pipelineStageKey: stageCustomKey, ownerUserId: input.actorUserId, nextAction: input.input.nextAction, nextActionAt: new Date(input.input.nextActionAt), createdByUserId: input.actorUserId }).returning({ id: opportunities.id });
        opportunityId = opportunity.id;
        await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId, fromStage: null, fromPipelineStageKey: null, toStage: stageValue, toPipelineId: pipelineId, toPipelineStageKey: stageCustomKey, actorUserId: input.actorUserId, reason: 'Opportunity created from an Inbox conversation.' });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'opportunity.created', entityType: 'opportunity', entityId: opportunityId, correlationId: input.correlationId, afterState: { stage: 'qualification', pipelineId, businessLineId: lead.businessLineId, source: 'inbox_conversation', conversationId: conversation.id, leadId: lead.id } });
      }
      await transaction.update(leads).set({ nextActionAt: dueAt, updatedAt: now }).where(and(eq(leads.id, lead.id), eq(leads.organizationId, input.organizationId)));
      if (opportunityId) await transaction.update(opportunities).set({ nextAction: input.input.nextAction, nextActionAt: dueAt, updatedAt: now }).where(and(eq(opportunities.id, opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.update(conversations).set({ accountId: lead.accountId, opportunityId: input.input.createOpportunity ? opportunityId : conversation.opportunityId, updatedAt: now }).where(and(eq(conversations.id, conversation.id), eq(conversations.organizationId, input.organizationId)));
      if (opportunityId && input.input.createOpportunity) {
        await transaction.insert(opportunityConversationContexts).values({ organizationId: input.organizationId, opportunityId, conversationId: conversation.id, summary: input.input.summary, confirmedFacts: input.input.confirmedFacts, unknowns: input.input.unknowns, capturedAt: now })
          .onConflictDoUpdate({ target: [opportunityConversationContexts.organizationId, opportunityConversationContexts.conversationId], set: { opportunityId, summary: input.input.summary, confirmedFacts: input.input.confirmedFacts, unknowns: input.input.unknowns, capturedAt: now } });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'opportunity.conversation_context_added', entityType: 'opportunity', entityId: opportunityId, correlationId: input.correlationId, afterState: { conversationId: conversation.id, leadId: lead.id, summaryLength: input.input.summary.length, created } });
      }
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: input.isPlatformOrganizationContext ? 'platform' : 'user', action: 'task.created', entityType: 'task', entityId: task.id, correlationId: input.correlationId, afterState: { leadId: lead.id, opportunityId: opportunityId ?? null, conversationId: conversation.id, source: 'inbox_follow_up', requestKey: input.input.requestKey, leadCreated, created } });
      await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: now.toISOString() })})`);
      return { opportunityId: input.input.createOpportunity ? opportunityId ?? null : null, taskId: task.id, leadId: lead.id, leadCreated, created };
    });
  }

  async isAssistantEnabled(organizationId: string, conversationId: string): Promise<boolean> {
    const [channel] = await database.select({ businessLineId: messagingChannels.businessLineId, lineStatus: businessLines.status, origin: conversations.origin, operationMode: messagingChannels.operationMode, inboundAssistantProfileId: messagingChannels.inboundAssistantProfileId, campaignReplyAssistantProfileId: messagingChannels.campaignReplyAssistantProfileId, outboundReplyAssistantProfileId: messagingChannels.outboundReplyAssistantProfileId, outboundAssistantProfileId: messagingChannels.outboundAssistantProfileId }).from(conversations)
      .innerJoin(messagingChannels, and(eq(messagingChannels.id, conversations.channelId), eq(messagingChannels.organizationId, conversations.organizationId)))
      .leftJoin(businessLines, and(eq(businessLines.id, messagingChannels.businessLineId), eq(businessLines.organizationId, messagingChannels.organizationId)))
      .where(and(eq(conversations.organizationId, organizationId), eq(conversations.id, conversationId))).limit(1);
    if (!channel || (channel.businessLineId && channel.lineStatus !== 'active')) return false;
    if (channel.origin === 'inbox') {
      if (!channel.businessLineId) return false;
      const [profile] = await database.select({ enabled: assistantProfiles.enabled }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.organizationId, organizationId), eq(assistantProfiles.businessLineId, channel.businessLineId), eq(assistantProfiles.direction, 'inbound'), eq(assistantProfiles.agentType, 'reply'), eq(assistantProfiles.replyContext, ASSISTANT_REPLY_CONTEXT.inboxSales))).limit(1);
      if (profile) return profile.enabled;
    }
    const selectedProfileId = selectAssistantReplyProfileId({ origin: channel.origin, operationMode: channelOperationModeSchema.parse(channel.operationMode), inboundAssistantProfileId: channel.inboundAssistantProfileId, campaignReplyAssistantProfileId: channel.campaignReplyAssistantProfileId, outboundReplyAssistantProfileId: channel.outboundReplyAssistantProfileId, outboundAssistantProfileId: channel.outboundAssistantProfileId });
    if (selectedProfileId) {
      const [profile] = await database.select({ enabled: assistantProfiles.enabled }).from(assistantProfiles)
        .where(and(eq(assistantProfiles.id, selectedProfileId), eq(assistantProfiles.organizationId, organizationId), eq(assistantProfiles.businessLineId, channel.businessLineId ?? ''))).limit(1);
      return profile?.enabled === true;
    }
    const [lineSettingsRows, orgSettingsRows] = await Promise.all([
      channel.businessLineId
        ? database.select({ enabled: agentSettings.enabled }).from(agentSettings)
            .where(and(eq(agentSettings.organizationId, organizationId), eq(agentSettings.businessLineId, channel.businessLineId), eq(agentSettings.agentKey, 'assistant'))).limit(1)
        : Promise.resolve<Array<{ enabled: boolean }>>([] as Array<{ enabled: boolean }>),
      database.select({ enabled: agentSettings.enabled }).from(agentSettings)
        .where(and(eq(agentSettings.organizationId, organizationId), isNull(agentSettings.businessLineId), eq(agentSettings.agentKey, 'assistant'))).limit(1),
    ]);
    if (lineSettingsRows[0]) return lineSettingsRows[0].enabled;
    return orgSettingsRows[0]?.enabled ?? false;
  }
}
