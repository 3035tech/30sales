import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { and, asc, count, desc, eq, exists, gte, ilike, inArray, isNotNull, isNull, lt, lte, notInArray, or, SQL, sql, sum } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { database } from '../db';
import { accounts, activities, auditEvents, businessLineMembers, businessLineProposalTemplates, businessLines, conversations, handoffs, leads, opportunities, opportunityAttachments, opportunityConversationContexts, opportunityProposals, opportunityStageHistory, people, pipelineStages, pipelines, tasks, userNotifications } from '../db/schema';
import { member, user } from '../db/auth-schema';
import { OpportunityAttachmentDto, OpportunityAssigneeDto, OpportunityHandoffDto, OpportunityHistoryRecordDto, OpportunityTimelineTaskDto, type OpportunityConversationContextDto, type OpportunityLastActivityDto, OpportunityProposalDto, OpportunityProposalTemplateDto, OpportunityConversationContextsQueryDto, OpportunityCommitmentsQueryDto, OpportunityCommitmentDto, OpportunityPageDto, OpportunityPipelineSummaryDto, OpportunityRecordDto, OpportunityRepositoryAssignOwnerDto, OpportunityRepositoryHistoryDto, OpportunityRepositoryListDto, OpportunityRepositoryTransitionDto, OpportunityNextActionUpdateRepositoryDto, type ProposalInputDto, type ProposalEditorNode, type CreateOpportunityDto } from './opportunities.dto';
import { ORGANIZATION_CLOSER_ROLES } from '../auth/authorization.constants';
import { TERMINAL_OPPORTUNITY_STAGES } from './opportunities.constants';

const owner = alias(user, 'opportunity_owner');
const taskOwner = alias(user, 'opportunity_task_owner');
const taskCreator = alias(user, 'opportunity_task_creator');
const creator = alias(user, 'opportunity_creator');
const historyActor = alias(user, 'opportunity_history_actor');
const handoffRequester = alias(user, 'opportunity_handoff_requester');
const handoffCloser = alias(user, 'opportunity_handoff_closer');
const customStage = alias(pipelineStages, 'opportunity_custom_stage');
const pipelineOrderStage = alias(pipelineStages, 'opportunity_order_stage');
const fromCustomStage = alias(pipelineStages, 'history_from_custom_stage');
const toCustomStage = alias(pipelineStages, 'history_to_custom_stage');
type OpportunityRow = { id: string; leadId: string; name: string; accountId: string; accountName: string; contactName: string | null; contactEmail: string | null; contactPhone: string | null; accountLegalName: string | null; accountTaxId: string | null; accountStudentCount: number | null; accountEmployeeCount: number | null; accountIndustry: OpportunityRecordDto['accountIndustry']; accountPrimaryBank: string | null; accountMarketSegment: OpportunityRecordDto['accountMarketSegment']; accountUsedSystemBefore: boolean | null; accountPreviousSystemName: string | null; pipelineId: string | null; stage: OpportunityRecordDto['stage']; pipelineStageKey: string | null; pipelineStageName: string | null; stageChangedAt: Date; ownerUserId: string | null; ownerName: string | null; createdByType: OpportunityRecordDto['createdByType']; createdByName: string | null; amount: string | null; currency: string | null; closedAt: Date | null; estimatedCloseDate: string | null; forecastCategory: OpportunityRecordDto["forecastCategory"]; lossReason: string | null; lossReasonCategory: OpportunityRecordDto["lossReasonCategory"]; nextAction: string | null; nextActionAt: Date | null; createdAt: Date; updatedAt: Date; planInterest: OpportunityRecordDto['planInterest']; sourceOrigin: OpportunityRecordDto['sourceOrigin']; latestActivity?: Omit<OpportunityLastActivityDto, 'occurredAt'> & { occurredAt: Date } | null };
function mapOpportunity(row: OpportunityRow, canUpdate = false, canEditDetails = canUpdate) {
  if (!row.pipelineId) throw new Error('Opportunity pipeline is not initialized');
  const lastActivity = row.latestActivity ? { ...row.latestActivity, occurredAt: row.latestActivity.occurredAt.toISOString() } : null;
  return new OpportunityRecordDto(row.id, row.leadId, row.name, row.accountId, row.accountName, row.contactName, row.contactEmail, row.contactPhone, row.accountLegalName, row.accountTaxId, row.accountStudentCount, row.accountEmployeeCount, row.accountIndustry, row.accountPrimaryBank, row.accountMarketSegment, row.accountUsedSystemBefore, row.accountPreviousSystemName, row.pipelineId, row.stage, row.pipelineStageKey, row.pipelineStageName, row.stageChangedAt.toISOString(), row.ownerUserId, row.ownerName, row.createdByType, row.createdByName, canUpdate, canEditDetails, row.amount, row.currency, row.closedAt?.toISOString() ?? null, row.estimatedCloseDate, row.forecastCategory, row.lossReason, row.lossReasonCategory, row.nextAction, row.nextActionAt?.toISOString() ?? null, row.createdAt.toISOString(), row.updatedAt.toISOString(), lastActivity, row.planInterest, row.sourceOrigin);
}

@Injectable()
export class OpportunitiesRepository {
  async inboxConversations(input: OpportunityConversationContextsQueryDto) {
    const opportunityConditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)];
    if (!input.canManageAll && !input.canViewBusinessLine) opportunityConditions.push(eq(opportunities.ownerUserId, input.userId));
    if (!input.canManageAll) opportunityConditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    const [opportunity] = await database.select({ id: opportunities.id }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(...opportunityConditions, eq(businessLines.status, 'active'))).limit(1);
    if (!opportunity) return null;
    return database.select({ id: conversations.id, displayName: conversations.displayName, provider: conversations.provider })
      .from(conversations).where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.opportunityId, opportunity.id), eq(conversations.conversationType, 'direct')))
      .orderBy(desc(conversations.lastMessageAt)).limit(50);
  }
  async create(input: { organizationId: string; actorUserId: string; values: CreateOpportunityDto; correlationId: string | null }): Promise<string | 'not_found' | 'lead_ineligible' | 'stage_unavailable' | 'already_exists'> {
    return database.transaction(async (transaction) => {
      const [lead] = await transaction.select({ id: leads.id, accountId: leads.accountId, personId: leads.personId, businessLineId: leads.businessLineId, accountName: accounts.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount })
        .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .where(and(eq(leads.id, input.values.leadId), eq(leads.organizationId, input.organizationId))).for('share', { of: [leads] }).limit(1);
      if (!lead) return 'not_found';
      const [pipeline] = await transaction.select({ id: pipelines.id, businessLineId: pipelines.businessLineId })
        .from(pipelines).where(and(eq(pipelines.id, input.values.pipelineId), eq(pipelines.organizationId, input.organizationId), eq(pipelines.isActive, true))).for('share').limit(1);
      if (!pipeline) return 'not_found';
      if (lead.businessLineId !== pipeline.businessLineId) return 'lead_ineligible';
      const [stage] = await transaction.select({ key: pipelineStages.key, stage: pipelineStages.stage })
        .from(pipelineStages).where(and(eq(pipelineStages.organizationId, input.organizationId), eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.key, input.values.pipelineStageKey), eq(pipelineStages.isActive, true))).limit(1);
      if (!stage?.stage || stage.stage === 'won' || stage.stage === 'lost') return 'stage_unavailable';
      const id = randomUUID();
      const [created] = await transaction.insert(opportunities).values({
        id, organizationId: input.organizationId, leadId: lead.id, accountId: lead.accountId, primaryPersonId: lead.personId,
        name: input.values.name, pipelineId: pipeline.id, stage: stage.stage, pipelineStageKey: stage.stage === 'custom' ? stage.key : null,
        ownerUserId: input.actorUserId, createdByUserId: input.actorUserId, createdByType: 'human', studentCountSnapshot: lead.studentCount,
        employeeCountSnapshot: lead.employeeCount, amount: input.values.amount, currency: input.values.currency,
        planInterest: input.values.planInterest, sourceOrigin: input.values.sourceOrigin, forecastCategory: input.values.forecastCategory,
        nextAction: input.values.nextAction, nextActionAt: new Date(input.values.nextActionAt), estimatedCloseDate: input.values.estimatedCloseDate,
      }).onConflictDoNothing({ target: [opportunities.organizationId, opportunities.leadId] }).returning({ id: opportunities.id });
      if (!created) return 'already_exists';
      await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId: id, toStage: stage.stage, toPipelineId: pipeline.id, toPipelineStageKey: stage.stage === 'custom' ? stage.key : null, actorUserId: input.actorUserId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'opportunity.created', entityType: 'opportunity', entityId: id, correlationId: input.correlationId, afterState: { leadId: lead.id, pipelineId: pipeline.id, stageKey: stage.key, source: 'pipeline' } });
      return created.id;
    });
  }
  async proposalTemplate(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; canViewBusinessLine?: boolean }): Promise<OpportunityProposalTemplateDto | null> {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')];
    if (!input.canManageAll) {
      if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
      conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    }
    const [opportunity] = await database.select({ businessLineId: pipelines.businessLineId }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(...conditions)).limit(1);
    if (!opportunity) return null;
    if (!opportunity.businessLineId) return new OpportunityProposalTemplateDto(null, null, null);
    const [template] = await database.select({ version: businessLineProposalTemplates.version, document: businessLineProposalTemplates.document, createdAt: businessLineProposalTemplates.createdAt }).from(businessLineProposalTemplates)
      .where(and(eq(businessLineProposalTemplates.organizationId, input.organizationId), eq(businessLineProposalTemplates.businessLineId, opportunity.businessLineId))).orderBy(desc(businessLineProposalTemplates.version)).limit(1);
    return new OpportunityProposalTemplateDto(template?.version ?? null, template?.document as ProposalEditorNode | null ?? null, template?.createdAt.toISOString() ?? null);
  }

  async createProposal(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; values: ProposalInputDto; fileName: string; mimeType: string; fileSize: number; storageKey: string; correlationId?: string }): Promise<OpportunityProposalDto | null> {
    return database.transaction(async (transaction) => {
      const [opportunity] = await transaction.select({ id: opportunities.id, ownerUserId: opportunities.ownerUserId, businessLineId: pipelines.businessLineId, stage: opportunities.stage }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')))
        .for('update', { of: [opportunities] }).limit(1);
      if (!opportunity || (!input.canManageAll && (opportunity.ownerUserId !== input.userId || !await this.lockLineMembership(transaction, input.organizationId, opportunity.businessLineId, input.userId)))) return null;
      const [last] = await transaction.select({ version: opportunityProposals.version }).from(opportunityProposals)
        .where(and(eq(opportunityProposals.organizationId, input.organizationId), eq(opportunityProposals.opportunityId, input.opportunityId)))
        .orderBy(desc(opportunityProposals.version)).limit(1);
      const [actor] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, input.userId)).limit(1);
      const [proposal] = await transaction.insert(opportunityProposals).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, version: (last?.version ?? 0) + 1, amount: input.values.amount, currency: input.values.currency, billingTerm: input.values.billingTerm, status: 'sent', sentAt: new Date(input.values.sentAt), fileName: input.fileName, mimeType: input.mimeType, fileSize: input.fileSize, storageKey: input.storageKey, createdByUserId: input.userId }).returning();
      await transaction.update(opportunities).set({ quotedAmount: input.values.amount, quotedCurrency: input.values.currency, quotedAt: new Date(input.values.sentAt), updatedAt: new Date() }).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.insert(activities).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, type: 'email', subject: `Proposal v${proposal.version} sent`, details: `${input.fileName} · ${input.values.billingTerm} · ${input.values.currency} ${input.values.amount}`, occurredAt: new Date(input.values.sentAt), createdByUserId: input.userId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.proposal_recorded', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, beforeState: null, afterState: { proposalId: proposal.id, version: proposal.version, amount: proposal.amount, currency: proposal.currency, billingTerm: proposal.billingTerm } });
      return new OpportunityProposalDto(proposal.id, proposal.version, proposal.amount, proposal.currency, proposal.billingTerm as OpportunityProposalDto['billingTerm'], 'sent', proposal.sentAt?.toISOString() ?? null, proposal.fileName, proposal.fileSize, actor?.name ?? '', proposal.createdAt.toISOString());
    });
  }

  async proposalGenerationContext(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean }) {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')];
    if (!input.canManageAll) conditions.push(eq(opportunities.ownerUserId, input.userId), this.lineMembershipCondition(input.organizationId, input.userId));
    const [row] = await database.select({ opportunityName: opportunities.name, companyName: accounts.name, contactName: people.name, contactEmail: people.email, businessLineId: businessLines.id, businessLineName: businessLines.name, businessLineDescription: businessLines.description, issuerName: businessLines.proposalIssuerName, issuerRepresentative: businessLines.proposalIssuerRepresentative, issuerRepresentativeTaxId: businessLines.proposalIssuerRepresentativeTaxId, issuerStateRegistration: businessLines.proposalIssuerStateRegistration, issuerCityRegistration: businessLines.proposalIssuerCityRegistration, issuerWebsite: businessLines.proposalIssuerWebsite, issuerTaxId: businessLines.proposalIssuerTaxId, issuerEmail: businessLines.proposalIssuerEmail, issuerPhone: businessLines.proposalIssuerPhone, issuerAddress: businessLines.proposalIssuerAddress, logoStorageKey: businessLines.proposalLogoStorageKey, logoMimeType: businessLines.proposalLogoMimeType })
      .from(opportunities).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
      .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(...conditions)).limit(1);
    return row ?? null;
  }

  async createGeneratedProposal(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; values: Pick<ProposalInputDto, 'amount' | 'currency' | 'billingTerm'>; fileName: string; mimeType: string; fileSize: number; storageKey: string; contentSnapshot: import('../db/schema').JsonValue; correlationId?: string }): Promise<OpportunityProposalDto | null> {
    return database.transaction(async (transaction) => {
      const [opportunity] = await transaction.select({ id: opportunities.id, ownerUserId: opportunities.ownerUserId, businessLineId: pipelines.businessLineId }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')))
        .for('update', { of: [opportunities] }).limit(1);
      if (!opportunity || (!input.canManageAll && (opportunity.ownerUserId !== input.userId || !await this.lockLineMembership(transaction, input.organizationId, opportunity.businessLineId, input.userId)))) return null;
      const [last] = await transaction.select({ version: opportunityProposals.version }).from(opportunityProposals).where(and(eq(opportunityProposals.organizationId, input.organizationId), eq(opportunityProposals.opportunityId, input.opportunityId))).orderBy(desc(opportunityProposals.version)).limit(1);
      const [actor] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, input.userId)).limit(1);
      const [proposal] = await transaction.insert(opportunityProposals).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, version: (last?.version ?? 0) + 1, amount: input.values.amount, currency: input.values.currency, billingTerm: input.values.billingTerm, status: 'generated', sentAt: null, contentSnapshot: input.contentSnapshot, fileName: input.fileName, mimeType: input.mimeType, fileSize: input.fileSize, storageKey: input.storageKey, createdByUserId: input.userId }).returning();
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.proposal_generated', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, beforeState: null, afterState: { proposalId: proposal.id, version: proposal.version, amount: proposal.amount, currency: proposal.currency, billingTerm: proposal.billingTerm } });
      return new OpportunityProposalDto(proposal.id, proposal.version, proposal.amount, proposal.currency, proposal.billingTerm as OpportunityProposalDto['billingTerm'], 'generated', null, proposal.fileName, proposal.fileSize, actor?.name ?? '', proposal.createdAt.toISOString());
    });
  }

  async markProposalSent(input: { organizationId: string; opportunityId: string; proposalId: string; userId: string; canManageAll: boolean; correlationId?: string }): Promise<OpportunityProposalDto | null | 'already_sent'> {
    return database.transaction(async (transaction) => {
      const [opportunity] = await transaction.select({ id: opportunities.id, ownerUserId: opportunities.ownerUserId, businessLineId: pipelines.businessLineId }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')))
        .for('update', { of: [opportunities] }).limit(1);
      if (!opportunity || (!input.canManageAll && (opportunity.ownerUserId !== input.userId || !await this.lockLineMembership(transaction, input.organizationId, opportunity.businessLineId, input.userId)))) return null;
      const [existing] = await transaction.select({ id: opportunityProposals.id, status: opportunityProposals.status, createdByUserId: opportunityProposals.createdByUserId }).from(opportunityProposals)
        .where(and(eq(opportunityProposals.id, input.proposalId), eq(opportunityProposals.opportunityId, input.opportunityId), eq(opportunityProposals.organizationId, input.organizationId))).for('update').limit(1);
      if (!existing) return null;
      if (existing.status === 'sent') return 'already_sent';
      const sentAt = new Date();
      const [proposal] = await transaction.update(opportunityProposals).set({ status: 'sent', sentAt }).where(and(eq(opportunityProposals.id, input.proposalId), eq(opportunityProposals.opportunityId, input.opportunityId), eq(opportunityProposals.organizationId, input.organizationId))).returning();
      const [author] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, existing.createdByUserId)).limit(1);
      await transaction.update(opportunities).set({ quotedAmount: proposal.amount, quotedCurrency: proposal.currency, quotedAt: sentAt, updatedAt: sentAt }).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.insert(activities).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, type: 'email', subject: `Proposal v${proposal.version} sent`, details: `${proposal.fileName} · ${proposal.billingTerm} · ${proposal.currency} ${proposal.amount}`, occurredAt: sentAt, createdByUserId: input.userId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.proposal_marked_sent', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, afterState: { proposalId: proposal.id, version: proposal.version, sentAt: sentAt.toISOString() } });
      return new OpportunityProposalDto(proposal.id, proposal.version, proposal.amount, proposal.currency, proposal.billingTerm as OpportunityProposalDto['billingTerm'], 'sent', sentAt.toISOString(), proposal.fileName, proposal.fileSize, author?.name ?? '', proposal.createdAt.toISOString());
    });
  }

  async listProposals(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; canViewBusinessLine?: boolean }): Promise<OpportunityProposalDto[] | null> {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)];
    if (!input.canManageAll) {
      if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
      conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    }
    const [accessible] = await database.select({ id: opportunities.id }).from(opportunities).innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId))).where(and(...conditions, eq(businessLines.status, 'active'))).limit(1);
    if (!accessible) return null;
    const rows = await database.select({ id: opportunityProposals.id, version: opportunityProposals.version, amount: opportunityProposals.amount, currency: opportunityProposals.currency, billingTerm: opportunityProposals.billingTerm, status: opportunityProposals.status, sentAt: opportunityProposals.sentAt, fileName: opportunityProposals.fileName, fileSize: opportunityProposals.fileSize, createdAt: opportunityProposals.createdAt, createdByName: user.name }).from(opportunityProposals).innerJoin(user, eq(user.id, opportunityProposals.createdByUserId)).where(and(eq(opportunityProposals.organizationId, input.organizationId), eq(opportunityProposals.opportunityId, input.opportunityId))).orderBy(desc(opportunityProposals.version));
    return rows.map((row) => new OpportunityProposalDto(row.id, row.version, row.amount, row.currency, row.billingTerm as OpportunityProposalDto['billingTerm'], row.status as 'generated' | 'sent', row.sentAt?.toISOString() ?? null, row.fileName, row.fileSize, row.createdByName, row.createdAt.toISOString()));
  }

  async proposalContent(input: { organizationId: string; opportunityId: string; proposalId: string; userId: string; canManageAll: boolean; canViewBusinessLine?: boolean; correlationId?: string }) {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(opportunityProposals.id, input.proposalId), eq(opportunityProposals.organizationId, input.organizationId)];
    if (!input.canManageAll) {
      if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
      conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    }
    const [row] = await database.select({ storageKey: opportunityProposals.storageKey, fileName: opportunityProposals.fileName, mimeType: opportunityProposals.mimeType }).from(opportunityProposals).innerJoin(opportunities, and(eq(opportunities.id, opportunityProposals.opportunityId), eq(opportunities.organizationId, opportunityProposals.organizationId))).innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId))).where(and(...conditions, eq(businessLines.status, 'active'))).limit(1);
    if (!row) return null;
    await database.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.proposal_downloaded', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, afterState: { proposalId: input.proposalId } });
    return row;
  }

  async listAttachments(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; canViewBusinessLine: boolean }) {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)];
    if (!input.canManageAll) {
      if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
      conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    }
    const [accessible] = await database.select({ id: opportunities.id }).from(opportunities).innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId))).where(and(...conditions, eq(businessLines.status, 'active'))).limit(1);
    if (!accessible) return null;
    const rows = await database.select({ id: opportunityAttachments.id, fileName: opportunityAttachments.fileName, mimeType: opportunityAttachments.mimeType, fileSize: opportunityAttachments.fileSize, createdAt: opportunityAttachments.createdAt, createdByName: user.name }).from(opportunityAttachments).innerJoin(user, eq(user.id, opportunityAttachments.createdByUserId)).where(and(eq(opportunityAttachments.organizationId, input.organizationId), eq(opportunityAttachments.opportunityId, input.opportunityId))).orderBy(desc(opportunityAttachments.createdAt));
    return rows.map((row) => new OpportunityAttachmentDto(row.id, row.fileName, row.mimeType, row.fileSize, row.createdByName, row.createdAt.toISOString()));
  }

  async createAttachment(input: { organizationId: string; opportunityId: string; userId: string; canManageAll: boolean; canViewBusinessLine: boolean; fileName: string; mimeType: string; fileSize: number; storageKey: string; correlationId?: string }) {
    return database.transaction(async (transaction) => {
      const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active')];
      if (!input.canManageAll) {
        if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
        conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
      }
      const [opportunity] = await transaction.select({ id: opportunities.id }).from(opportunities).innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId))).where(and(...conditions)).for('update', { of: [opportunities] }).limit(1);
      if (!opportunity) return null;
      const [row] = await transaction.insert(opportunityAttachments).values({ organizationId: input.organizationId, opportunityId: input.opportunityId, createdByUserId: input.userId, fileName: input.fileName, mimeType: input.mimeType, fileSize: input.fileSize, storageKey: input.storageKey }).returning();
      const [actor] = await transaction.select({ name: user.name }).from(user).where(eq(user.id, input.userId)).limit(1);
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.attachment_added', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, afterState: { attachmentId: row.id, fileName: row.fileName, mimeType: row.mimeType, fileSize: row.fileSize } });
      return new OpportunityAttachmentDto(row.id, row.fileName, row.mimeType, row.fileSize, actor?.name ?? '', row.createdAt.toISOString());
    });
  }

  async attachmentContent(input: { organizationId: string; opportunityId: string; attachmentId: string; userId: string; canManageAll: boolean; canViewBusinessLine: boolean; correlationId?: string }) {
    const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(opportunityAttachments.id, input.attachmentId), eq(opportunityAttachments.opportunityId, input.opportunityId), eq(opportunityAttachments.organizationId, input.organizationId), eq(businessLines.status, 'active')];
    if (!input.canManageAll) {
      if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
      conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    }
    const [row] = await database.select({ storageKey: opportunityAttachments.storageKey, fileName: opportunityAttachments.fileName, mimeType: opportunityAttachments.mimeType }).from(opportunityAttachments).innerJoin(opportunities, and(eq(opportunities.id, opportunityAttachments.opportunityId), eq(opportunities.organizationId, opportunityAttachments.organizationId))).innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId))).innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId))).where(and(...conditions)).limit(1);
    if (!row) return null;
    await database.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.attachment_downloaded', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, afterState: { attachmentId: input.attachmentId } });
    return row;
  }
  async deleteAttachment(input: { organizationId: string; opportunityId: string; attachmentId: string; userId: string; canManageAll: boolean; canViewBusinessLine: boolean; correlationId?: string }) {
    return database.transaction(async (transaction) => {
      const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(opportunityAttachments.id, input.attachmentId), eq(opportunityAttachments.opportunityId, input.opportunityId), eq(opportunityAttachments.organizationId, input.organizationId), eq(businessLines.status, 'active')];
      if (!input.canManageAll) {
        if (!input.canViewBusinessLine) conditions.push(eq(opportunities.ownerUserId, input.userId));
        conditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
      }
      const [attachment] = await transaction.select({ storageKey: opportunityAttachments.storageKey, fileName: opportunityAttachments.fileName }).from(opportunityAttachments)
        .innerJoin(opportunities, and(eq(opportunities.id, opportunityAttachments.opportunityId), eq(opportunities.organizationId, opportunityAttachments.organizationId)))
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(...conditions)).for('update', { of: [opportunityAttachments] }).limit(1);
      if (!attachment) return null;
      await transaction.delete(opportunityAttachments).where(and(eq(opportunityAttachments.id, input.attachmentId), eq(opportunityAttachments.opportunityId, input.opportunityId), eq(opportunityAttachments.organizationId, input.organizationId)));
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.userId, actorType: 'user', action: 'opportunity.attachment_deleted', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, afterState: { attachmentId: input.attachmentId, fileName: attachment.fileName } });
      return attachment;
    });
  }
  private conditions(input: OpportunityRepositoryListDto): SQL[] {
    const conditions: SQL[] = [eq(opportunities.organizationId, input.organizationId)];
    if (input.accessibleBusinessLineIds) conditions.push(inArray(opportunities.pipelineId, database.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.organizationId, input.organizationId), inArray(pipelines.businessLineId, input.accessibleBusinessLineIds)))));
    if (input.query.businessLineId) conditions.push(inArray(opportunities.pipelineId, database.select({ id: pipelines.id }).from(pipelines).where(and(eq(pipelines.organizationId, input.organizationId), eq(pipelines.businessLineId, input.query.businessLineId)))));
    if (input.query.opportunityId) conditions.push(eq(opportunities.id, input.query.opportunityId));
    if (input.query.pipelineId) conditions.push(eq(opportunities.pipelineId, input.query.pipelineId));
    if (input.query.view !== 'all' || input.query.forecastCategory) conditions.push(notInArray(opportunities.stage, ['won', 'lost']));
    if (input.query.stage) conditions.push(eq(opportunities.stage, input.query.stage));
    if (input.query.pipelineStageKey) conditions.push(eq(opportunities.pipelineStageKey, input.query.pipelineStageKey));
    if (input.query.assignedToUserId === 'unassigned') conditions.push(isNull(opportunities.ownerUserId));
    else if (input.query.assignedToUserId) conditions.push(eq(opportunities.ownerUserId, input.query.assignedToUserId));
    if (input.query.noNextAction) conditions.push(isNull(opportunities.nextActionAt));
    if (input.query.dueAfter) conditions.push(gte(opportunities.nextActionAt, new Date(input.query.dueAfter)));
    if (input.query.dueBefore) conditions.push(lt(opportunities.nextActionAt, new Date(input.query.dueBefore)));
    if (input.query.forecastCategory) conditions.push(eq(opportunities.forecastCategory, input.query.forecastCategory));
    if (input.query.expectedCloseFrom) conditions.push(gte(opportunities.estimatedCloseDate, input.query.expectedCloseFrom));
    if (input.query.expectedCloseTo) conditions.push(lte(opportunities.estimatedCloseDate, input.query.expectedCloseTo));
    if (input.query.currency) conditions.push(eq(opportunities.currency, input.query.currency));
    if (input.query.lossReasonCategory === 'uncategorized') conditions.push(isNull(opportunities.lossReasonCategory));
    else if (input.query.lossReasonCategory) conditions.push(eq(opportunities.lossReasonCategory, input.query.lossReasonCategory));
    if (input.query.closedAfter) conditions.push(gte(opportunities.closedAt, new Date(input.query.closedAfter)));
    if (input.query.closedBefore) conditions.push(lt(opportunities.closedAt, new Date(input.query.closedBefore)));
    if (input.query.view === 'mine') conditions.push(eq(opportunities.ownerUserId, input.userId));
    if (input.query.view === 'unassigned') conditions.push(isNull(opportunities.ownerUserId));
    if (input.query.view === 'no_next_action') conditions.push(isNull(opportunities.nextActionAt));
    if (input.query.view === 'overdue') conditions.push(lt(opportunities.nextActionAt, new Date()), isNull(opportunities.closedAt));
    if (input.query.view === 'stale') conditions.push(lt(opportunities.stageChangedAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)), isNull(opportunities.closedAt));
    if (input.query.search) {
      const pattern = `%${input.query.search}%`;
      conditions.push(or(ilike(accounts.name, pattern), ilike(people.name, pattern), ilike(people.email, pattern), ilike(people.phone, pattern), ilike(opportunities.name, pattern), ilike(opportunities.nextAction, pattern), ilike(owner.name, pattern))!);
    }
    return conditions;
  }

  async canAccessOpportunity(organizationId: string, opportunityId: string, userId: string, canManageAll: boolean): Promise<boolean> {
    const base = database.select({ id: opportunities.id }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId), eq(businessLines.status, 'active')));
    if (canManageAll) return (await base.limit(1)).length > 0;
    const rows = await database.select({ id: opportunities.id }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLineMembers, and(eq(businessLineMembers.organizationId, pipelines.organizationId), eq(businessLineMembers.businessLineId, pipelines.businessLineId)))
      .innerJoin(member, and(eq(member.id, businessLineMembers.memberId), eq(member.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, opportunityId), eq(member.userId, userId), eq(businessLines.status, 'active'))).limit(1);
    return rows.length > 0;
  }

  private async selectRows(input: OpportunityRepositoryListDto, conditions: SQL[]) {
    const sortColumn = input.query.sortBy === 'accountName' ? accounts.name
      : input.query.sortBy === 'contactName' ? people.name
        : input.query.sortBy === 'stageChangedAt' ? opportunities.stageChangedAt
          : input.query.sortBy === 'opportunityName' ? opportunities.name
          : input.query.sortBy === 'stage' ? pipelineOrderStage.position
              : input.query.sortBy === 'ownerName' ? owner.name
                : opportunities.nextActionAt;
    const direction = input.query.sortDirection === 'desc' ? desc : asc;
    const rows = await database.select({ id: opportunities.id, leadId: opportunities.leadId, name: opportunities.name, accountId: opportunities.accountId, accountName: accounts.name, contactName: people.name, contactEmail: people.email, contactPhone: people.phone, accountLegalName: accounts.legalName, accountTaxId: accounts.taxId, accountStudentCount: accounts.studentCount, accountEmployeeCount: accounts.employeeCount, accountIndustry: accounts.industry, accountPrimaryBank: accounts.primaryBank, accountMarketSegment: accounts.marketSegment, accountUsedSystemBefore: accounts.usedSystemBefore, accountPreviousSystemName: accounts.previousSystemName, pipelineId: opportunities.pipelineId, stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, pipelineStageName: customStage.name, stageChangedAt: opportunities.stageChangedAt, ownerUserId: opportunities.ownerUserId, ownerName: owner.name, createdByType: opportunities.createdByType, createdByName: creator.name, amount: opportunities.amount, planInterest: opportunities.planInterest, sourceOrigin: opportunities.sourceOrigin, currency: opportunities.currency, closedAt: opportunities.closedAt, estimatedCloseDate: opportunities.estimatedCloseDate, forecastCategory: opportunities.forecastCategory, lossReason: opportunities.lossReason, lossReasonCategory: opportunities.lossReasonCategory, nextAction: opportunities.nextAction, nextActionAt: opportunities.nextActionAt, createdAt: opportunities.createdAt, updatedAt: opportunities.updatedAt })
      .from(opportunities).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
      .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
      .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
      .leftJoin(customStage, and(eq(customStage.organizationId, opportunities.organizationId), eq(customStage.pipelineId, opportunities.pipelineId), eq(customStage.key, opportunities.pipelineStageKey)))
      .leftJoin(pipelineOrderStage, and(eq(pipelineOrderStage.organizationId, opportunities.organizationId), eq(pipelineOrderStage.pipelineId, opportunities.pipelineId), sql`case when ${opportunities.stage} = 'custom' then ${pipelineOrderStage.key} = ${opportunities.pipelineStageKey} else ${pipelineOrderStage.stage} = ${opportunities.stage} end`))
      .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).leftJoin(creator, eq(creator.id, opportunities.createdByUserId)).where(and(...conditions))
      .orderBy(direction(sortColumn), asc(opportunities.id)).limit(input.query.limit).offset(input.query.offset);
    if (rows.length === 0) return rows;
    const latestActivities = await database.selectDistinctOn([activities.opportunityId], { opportunityId: activities.opportunityId, type: activities.type, subject: activities.subject, result: activities.result, occurredAt: activities.occurredAt })
      .from(activities)
      .where(and(eq(activities.organizationId, input.organizationId), inArray(activities.opportunityId, rows.map((row) => row.id))))
      .orderBy(activities.opportunityId, desc(activities.occurredAt), desc(activities.createdAt));
    const activityByOpportunity = new Map(latestActivities.map((activity) => [activity.opportunityId, { type: activity.type, subject: activity.subject, result: activity.result, occurredAt: activity.occurredAt }]));
    return rows.map((row) => ({ ...row, latestActivity: activityByOpportunity.get(row.id) ?? null }));
  }

  async conversationContexts(input: OpportunityConversationContextsQueryDto): Promise<OpportunityConversationContextDto[] | null> {
    const opportunityConditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)];
    if (!input.canManageAll && !input.canViewBusinessLine) opportunityConditions.push(eq(opportunities.ownerUserId, input.userId));
    if (!input.canManageAll) opportunityConditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    const [opportunity] = await database.select({ id: opportunities.id }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(...opportunityConditions, eq(businessLines.status, 'active'))).limit(1);
    if (!opportunity) return null;
    const rows = await database.select({ conversationId: opportunityConversationContexts.conversationId, summary: opportunityConversationContexts.summary, confirmedFacts: opportunityConversationContexts.confirmedFacts, unknowns: opportunityConversationContexts.unknowns, capturedAt: opportunityConversationContexts.capturedAt })
      .from(opportunityConversationContexts)
      .where(and(eq(opportunityConversationContexts.organizationId, input.organizationId), eq(opportunityConversationContexts.opportunityId, opportunity.id)))
      .orderBy(desc(opportunityConversationContexts.capturedAt));
    return rows.map((row) => ({ ...row, capturedAt: row.capturedAt.toISOString() }));
  }

  async commitments(input: OpportunityCommitmentsQueryDto): Promise<OpportunityCommitmentDto[] | null> {
    const opportunityConditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId)];
    if (!input.canManageAll && !input.canViewBusinessLine) opportunityConditions.push(eq(opportunities.ownerUserId, input.userId));
    if (!input.canManageAll) opportunityConditions.push(this.lineMembershipCondition(input.organizationId, input.userId));
    const [opportunity] = await database.select({ id: opportunities.id, leadId: opportunities.leadId }).from(opportunities)
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
      .where(and(...opportunityConditions, eq(businessLines.status, 'active'))).limit(1);
    if (!opportunity) return null;
    const rows = await database.select({ id: tasks.id, title: tasks.title, type: tasks.type, dueAt: tasks.dueAt, assignedToUserId: tasks.assignedToUserId, assignedToName: taskOwner.name, sourceConversationId: tasks.sourceConversationId }).from(tasks)
      .innerJoin(leads, and(eq(leads.id, tasks.leadId), eq(leads.organizationId, tasks.organizationId)))
      .leftJoin(taskOwner, eq(taskOwner.id, tasks.assignedToUserId))
      .where(and(eq(tasks.organizationId, input.organizationId), eq(tasks.leadId, opportunity.leadId), eq(tasks.status, 'open')))
      .orderBy(asc(tasks.dueAt)).limit(20);
    return rows.map((row) => new OpportunityCommitmentDto(row.id, row.title, row.type, row.dueAt.toISOString(), row.assignedToUserId, row.assignedToName, row.sourceConversationId));
  }

  private lineMembershipCondition(organizationId: string, userId: string): SQL {
    return exists(database.select({ id: businessLineMembers.businessLineId }).from(businessLineMembers)
      .innerJoin(member, and(eq(member.id, businessLineMembers.memberId), eq(member.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId), eq(pipelines.businessLineId, businessLineMembers.businessLineId)))
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(member.userId, userId), eq(businessLines.status, 'active'))));
  }

  private async lockLineMembership(transaction: Parameters<Parameters<typeof database.transaction>[0]>[0], organizationId: string, businessLineId: string | null, userId: string): Promise<boolean> {
    if (!businessLineId) return false;
    const [membership] = await transaction.select({ businessLineId: businessLineMembers.businessLineId }).from(businessLineMembers)
      .innerJoin(member, and(eq(member.id, businessLineMembers.memberId), eq(member.organizationId, businessLineMembers.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, businessLineId), eq(member.userId, userId), eq(businessLines.status, 'active')))
      .for('share', { of: [businessLineMembers, businessLines] }).limit(1);
    return Boolean(membership);
  }

  async list(input: OpportunityRepositoryListDto): Promise<OpportunityRecordDto[]> {
    const rows = await this.selectRows(input, this.conditions(input));
    return rows.map((row) => mapOpportunity(row, input.canManageAll || row.ownerUserId === input.userId, input.canManageAll || input.canEditOwned));
  }

  async page(input: OpportunityRepositoryListDto): Promise<OpportunityPageDto> {
    const conditions = this.conditions(input);
    const [rows, totalRows] = await Promise.all([
      this.selectRows(input, conditions),
      database.select({ total: count() }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...conditions)),
    ]);
    const total = totalRows[0]?.total ?? 0;
    const data = rows.map((row) => mapOpportunity(row, input.canManageAll || row.ownerUserId === input.userId, input.canManageAll || input.canEditOwned));
    return new OpportunityPageDto(data, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + data.length < total });
  }

  async summary(input: OpportunityRepositoryListDto): Promise<OpportunityPipelineSummaryDto> {
    const conditions = this.conditions({ ...input, query: { ...input.query, opportunityId: undefined, limit: 1, offset: 0 } });
    const openStageCondition = notInArray(opportunities.stage, ['won', 'lost']);
    const atRiskCondition = or(isNull(opportunities.nextActionAt), lt(opportunities.nextActionAt, new Date()), lt(opportunities.stageChangedAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)))!;
    const viewCountConditions = this.conditions({ ...input, query: { ...input.query, view: 'all', opportunityId: undefined, limit: 1, offset: 0 } });
    const [summaryCountRows, valueRows, stageRows, stageValueRows, viewCountRows] = await Promise.all([
      database.select({
        open: sql<number>`count(*) filter (where ${openStageCondition})::int`,
        atRisk: sql<number>`count(*) filter (where ${openStageCondition} and ${atRiskCondition})::int`,
      }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...conditions)),
      database.select({ currency: opportunities.currency, amount: sum(opportunities.amount) }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...conditions, openStageCondition, isNotNull(opportunities.currency), isNotNull(opportunities.amount))).groupBy(opportunities.currency),
      database.select({ stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, total: count() }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...conditions)).groupBy(opportunities.stage, opportunities.pipelineStageKey),
      database.select({ stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, currency: opportunities.currency, amount: sum(opportunities.amount) }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...conditions, isNotNull(opportunities.currency), isNotNull(opportunities.amount))).groupBy(opportunities.stage, opportunities.pipelineStageKey, opportunities.currency),
      database.select({
        mine: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.ownerUserId} = ${input.userId})::int`,
        all: sql<number>`count(*)::int`,
        unassigned: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.ownerUserId} is null)::int`,
        noNextAction: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.nextActionAt} is null)::int`,
        overdue: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.nextActionAt} < now() and ${opportunities.closedAt} is null)::int`,
        stale: sql<number>`count(*) filter (where ${opportunities.stage} not in ('won', 'lost') and ${opportunities.stageChangedAt} < now() - interval '7 days' and ${opportunities.closedAt} is null)::int`,
      }).from(opportunities)
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).where(and(...viewCountConditions)),
    ]);
    const viewCounts = {
      mine: Number(viewCountRows[0]?.mine ?? 0),
      all: Number(viewCountRows[0]?.all ?? 0),
      unassigned: Number(viewCountRows[0]?.unassigned ?? 0),
      no_next_action: Number(viewCountRows[0]?.noNextAction ?? 0),
      overdue: Number(viewCountRows[0]?.overdue ?? 0),
      stale: Number(viewCountRows[0]?.stale ?? 0),
    };
    return new OpportunityPipelineSummaryDto(
      summaryCountRows[0]?.open ?? 0,
      summaryCountRows[0]?.atRisk ?? 0,
      valueRows.flatMap((row) => row.currency && row.amount ? [{ currency: row.currency, amount: row.amount }] : []),
      stageRows.map((row) => ({ stage: row.stage, pipelineStageKey: row.pipelineStageKey, count: row.total })),
      stageValueRows.flatMap((row) => row.currency && row.amount ? [{ stage: row.stage, pipelineStageKey: row.pipelineStageKey, currency: row.currency, amount: row.amount }] : []),
      viewCounts,
    );
  }

  async listAssignees(organizationId: string, userId: string, canManageAll: boolean): Promise<OpportunityAssigneeDto[]> {
    const rows = await database.select({ id: user.id, name: user.name, businessLineId: businessLineMembers.businessLineId }).from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .innerJoin(businessLineMembers, and(eq(businessLineMembers.memberId, member.id), eq(businessLineMembers.organizationId, member.organizationId)))
      .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
      .where(and(eq(member.organizationId, organizationId), canManageAll ? undefined : eq(member.userId, userId), eq(businessLines.status, 'active'), sql`string_to_array(replace(${member.role}, ' ', ''), ',') @> ARRAY[${ORGANIZATION_CLOSER_ROLES[0]}]::text[]`))
      .orderBy(asc(user.name), asc(businessLineMembers.businessLineId));
    const assignees = new Map<string, { name: string; businessLineIds: string[] }>();
    for (const row of rows) {
      const existing = assignees.get(row.id);
      if (existing) existing.businessLineIds.push(row.businessLineId);
      else assignees.set(row.id, { name: row.name, businessLineIds: [row.businessLineId] });
    }
    return [...assignees].map(([id, assignee]) => new OpportunityAssigneeDto(id, assignee.name, assignee.businessLineIds));
  }

  async assignOwner(input: OpportunityRepositoryAssignOwnerDto): Promise<OpportunityRecordDto | 'invalid_assignee' | 'terminal_opportunity' | null> {
    const opportunityId = await database.transaction(async (transaction): Promise<string | 'invalid_assignee' | null> => {
      const [current] = await transaction.select({ ownerUserId: opportunities.ownerUserId, stage: opportunities.stage, businessLineId: pipelines.businessLineId }).from(opportunities)
        .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .innerJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(businessLines.status, 'active'))).for('update', { of: opportunities }).limit(1);
      if (!current) return null;
      if (current.stage === 'won' || current.stage === 'lost') return 'terminal_opportunity';
      if (input.canClaimUnassigned && (input.ownerUserId !== input.actorUserId || current.ownerUserId !== null)) return 'invalid_assignee';
      if (input.ownerUserId) {
        if (!current.businessLineId) return 'invalid_assignee';
        const [eligible] = await transaction.select({ id: member.id }).from(member)
          .innerJoin(businessLineMembers, and(eq(businessLineMembers.memberId, member.id), eq(businessLineMembers.organizationId, member.organizationId), eq(businessLineMembers.businessLineId, current.businessLineId)))
          .where(and(eq(member.organizationId, input.organizationId), eq(member.userId, input.ownerUserId), sql`string_to_array(replace(${member.role}, ' ', ''), ',') @> ARRAY[${ORGANIZATION_CLOSER_ROLES[0]}]::text[]`)).limit(1);
        if (!eligible) return 'invalid_assignee';
      }
      if (current.ownerUserId === input.ownerUserId) return input.opportunityId;
      const [updated] = await transaction.update(opportunities).set({ ownerUserId: input.ownerUserId, updatedAt: new Date() })
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId))).returning({ id: opportunities.id });
      if (!updated) return null;
      const [auditEvent] = await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'opportunity.owner_changed', entityType: 'opportunity', entityId: input.opportunityId, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId }, afterState: { ownerUserId: input.ownerUserId } }).returning({ id: auditEvents.id });
      if (input.ownerUserId && input.ownerUserId !== input.actorUserId) await transaction.insert(userNotifications).values({ organizationId: input.organizationId, recipientUserId: input.ownerUserId, opportunityId: input.opportunityId, notificationType: 'opportunity_assigned', idempotencyKey: `opportunity-assigned:${auditEvent.id}` }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      return updated.id;
    });
    if (opportunityId === 'invalid_assignee') return opportunityId;
    if (opportunityId === 'terminal_opportunity') return opportunityId;
    return opportunityId ? this.findAssignedOpportunity(input) : null;
  }

  private async findAssignedOpportunity(input: OpportunityRepositoryAssignOwnerDto): Promise<OpportunityRecordDto | null> {
    const [row] = await database.select({ id: opportunities.id, leadId: opportunities.leadId, name: opportunities.name, accountId: opportunities.accountId, accountName: accounts.name, contactName: people.name, contactEmail: people.email, contactPhone: people.phone, accountLegalName: accounts.legalName, accountTaxId: accounts.taxId, accountStudentCount: accounts.studentCount, accountEmployeeCount: accounts.employeeCount, accountIndustry: accounts.industry, accountPrimaryBank: accounts.primaryBank, accountMarketSegment: accounts.marketSegment, accountUsedSystemBefore: accounts.usedSystemBefore, accountPreviousSystemName: accounts.previousSystemName, pipelineId: opportunities.pipelineId, stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, pipelineStageName: customStage.name, stageChangedAt: opportunities.stageChangedAt, ownerUserId: opportunities.ownerUserId, ownerName: owner.name, createdByType: opportunities.createdByType, createdByName: creator.name, amount: opportunities.amount, planInterest: opportunities.planInterest, sourceOrigin: opportunities.sourceOrigin, currency: opportunities.currency, closedAt: opportunities.closedAt, estimatedCloseDate: opportunities.estimatedCloseDate, forecastCategory: opportunities.forecastCategory, lossReason: opportunities.lossReason, lossReasonCategory: opportunities.lossReasonCategory, nextAction: opportunities.nextAction, nextActionAt: opportunities.nextActionAt, createdAt: opportunities.createdAt, updatedAt: opportunities.updatedAt })
      .from(opportunities).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
      .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
      .leftJoin(customStage, and(eq(customStage.organizationId, opportunities.organizationId), eq(customStage.pipelineId, opportunities.pipelineId), eq(customStage.key, opportunities.pipelineStageKey)))
      .leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).leftJoin(creator, eq(creator.id, opportunities.createdByUserId)).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId))).limit(1);
    return row ? mapOpportunity(row, true) : null;
  }

  async transition(input: OpportunityRepositoryTransitionDto): Promise<OpportunityRecordDto | null | 'different_business_line' | 'invalid_assignee'> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ pipelineId: opportunities.pipelineId, businessLineId: pipelines.businessLineId, ownerUserId: opportunities.ownerUserId, stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, amount: opportunities.amount, currency: opportunities.currency, closedAt: opportunities.closedAt, estimatedCloseDate: opportunities.estimatedCloseDate, forecastCategory: opportunities.forecastCategory, lossReason: opportunities.lossReason, lossReasonCategory: opportunities.lossReasonCategory, nextAction: opportunities.nextAction, nextActionAt: opportunities.nextActionAt }).from(opportunities)
        .leftJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId))).for('update', { of: [opportunities] }).limit(1);
      if (!current || current.stage !== input.input.expectedStage || current.pipelineStageKey !== (input.input.expectedPipelineStageKey ?? null) || (input.input.expectedPipelineId && current.pipelineId !== input.input.expectedPipelineId)) return null;
      if (!input.canManageAll && !await this.lockLineMembership(transaction, input.organizationId, current.businessLineId, input.actorUserId)) return null;
      const detailsOnly = input.input.stage === current.stage && (input.input.pipelineId ?? current.pipelineId) === current.pipelineId && (input.input.pipelineStageKey ?? null) === current.pipelineStageKey;
      if (current.stage === 'won' && !detailsOnly) return null;
      if (current.stage === 'lost' && !detailsOnly && (!input.input.reason || input.input.reason.trim().length < 3)) return null;
      if (!input.canManageAll && input.input.ownerUserId !== undefined && (input.input.ownerUserId !== input.actorUserId || current.ownerUserId !== null)) return 'invalid_assignee';
      const targetPipelineId = input.input.pipelineId ?? current.pipelineId;
      if (!targetPipelineId) return null;
      const [targetPipeline] = await transaction.select({ id: pipelines.id, businessLineId: pipelines.businessLineId }).from(pipelines)
        .leftJoin(businessLines, and(eq(businessLines.id, pipelines.businessLineId), eq(businessLines.organizationId, pipelines.organizationId)))
        .where(and(eq(pipelines.organizationId, input.organizationId), eq(pipelines.id, targetPipelineId), eq(pipelines.isActive, true), or(isNull(pipelines.businessLineId), eq(businessLines.status, 'active')))).for('share', { of: [pipelines] }).limit(1);
      if (!targetPipeline) return null;
      if (targetPipeline.businessLineId !== current.businessLineId) return 'different_business_line';
      if (input.input.ownerUserId !== undefined && input.input.ownerUserId !== null) {
        if (!targetPipeline.businessLineId) return 'invalid_assignee';
        const [eligible] = await transaction.select({ id: member.id }).from(member)
          .innerJoin(businessLineMembers, and(eq(businessLineMembers.memberId, member.id), eq(businessLineMembers.organizationId, member.organizationId), eq(businessLineMembers.businessLineId, targetPipeline.businessLineId)))
          .where(and(eq(member.organizationId, input.organizationId), eq(member.userId, input.input.ownerUserId), sql`string_to_array(replace(${member.role}, ' ', ''), ',') @> ARRAY[${ORGANIZATION_CLOSER_ROLES[0]}]::text[]`)).limit(1);
        if (!eligible) return 'invalid_assignee';
      }
      if (input.input.stage === 'custom') {
        const pipelineStageKey = input.input.pipelineStageKey;
        if (!pipelineStageKey) return null;
        const [target] = await transaction.select({ key: pipelineStages.key }).from(pipelineStages).where(and(eq(pipelineStages.organizationId, input.organizationId), eq(pipelineStages.pipelineId, targetPipelineId), eq(pipelineStages.key, pipelineStageKey), eq(pipelineStages.stage, 'custom'), eq(pipelineStages.isActive, true), eq(pipelineStages.isSystem, false))).for('share').limit(1);
        if (!target) return null;
      } else {
        const [target] = await transaction.select({ key: pipelineStages.key }).from(pipelineStages).where(and(eq(pipelineStages.organizationId, input.organizationId), eq(pipelineStages.pipelineId, targetPipelineId), eq(pipelineStages.stage, input.input.stage), eq(pipelineStages.isActive, true), eq(pipelineStages.isSystem, true))).for('share').limit(1);
        if (!target) return null;
      }
      const terminal = input.input.stage === 'won' || input.input.stage === 'lost';
      const values = {
        pipelineId: targetPipelineId,
        ownerUserId: input.input.ownerUserId === undefined || input.input.ownerUserId === current.ownerUserId ? undefined : input.input.ownerUserId,
        stage: input.input.stage,
        pipelineStageKey: input.input.pipelineStageKey ?? null,
        stageChangedAt: current.pipelineId === targetPipelineId && current.stage === input.input.stage && current.pipelineStageKey === (input.input.pipelineStageKey ?? null) ? undefined : new Date(),
        updatedAt: new Date(),
        nextAction: terminal ? null : input.input.nextAction ?? null,
        nextActionAt: terminal ? null : input.input.nextActionAt ? new Date(input.input.nextActionAt) : null,
        amount: input.input.amount,
        currency: input.input.currency,
        quotedAmount: input.input.stage === 'proposal_sent' && input.input.amount ? input.input.amount : undefined,
        quotedCurrency: input.input.stage === 'proposal_sent' && input.input.amount ? input.input.currency : undefined,
        quotedAt: input.input.stage === 'proposal_sent' && input.input.amount ? new Date() : undefined,
        closedAt: input.input.stage === 'won' && input.input.closedAt ? new Date(input.input.closedAt) : null,
        estimatedCloseDate: input.input.estimatedCloseDate,
        forecastCategory: input.input.forecastCategory,
        lossReason: input.input.stage === 'lost' ? input.input.lossReason ?? null : null,
        lossReasonCategory: input.input.stage === 'lost' ? input.input.lossReasonCategory ?? null : null,
      };
      const conditions = [eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId), eq(opportunities.stage, current.stage)];
      if (!input.canManageAll) {
        if (!(detailsOnly && input.canEditAllInLine)) conditions.push(eq(opportunities.ownerUserId, input.actorUserId));
        conditions.push(this.lineMembershipCondition(input.organizationId, input.actorUserId));
      }
      const [updated] = await transaction.update(opportunities).set(values).where(and(...conditions)).returning({ id: opportunities.id });
      if (!updated) return null;
      const ownerChanged = input.input.ownerUserId !== undefined && input.input.ownerUserId !== current.ownerUserId;
      if (ownerChanged) {
        const [ownerAudit] = await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'opportunity.owner_changed', entityType: 'opportunity', entityId: updated.id, correlationId: input.correlationId, beforeState: { ownerUserId: current.ownerUserId }, afterState: { ownerUserId: input.input.ownerUserId ?? null } }).returning({ id: auditEvents.id });
        if (input.input.ownerUserId && input.input.ownerUserId !== input.actorUserId) await transaction.insert(userNotifications).values({ organizationId: input.organizationId, recipientUserId: input.input.ownerUserId, opportunityId: input.opportunityId, notificationType: 'opportunity_assigned', idempotencyKey: `opportunity-assigned:${ownerAudit.id}` }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      }
      if (!detailsOnly) await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId: updated.id, fromStage: current.stage, fromPipelineId: current.pipelineId, fromPipelineStageKey: current.pipelineStageKey, toStage: input.input.stage, toPipelineId: targetPipelineId, toPipelineStageKey: input.input.pipelineStageKey ?? null, actorUserId: input.actorUserId, reason: input.input.reason ?? input.input.lossReason ?? null });
      const [row] = await transaction.select({ id: opportunities.id, leadId: opportunities.leadId, name: opportunities.name, accountId: opportunities.accountId, accountName: accounts.name, contactName: people.name, contactEmail: people.email, contactPhone: people.phone, accountLegalName: accounts.legalName, accountTaxId: accounts.taxId, accountStudentCount: accounts.studentCount, accountEmployeeCount: accounts.employeeCount, accountIndustry: accounts.industry, accountPrimaryBank: accounts.primaryBank, accountMarketSegment: accounts.marketSegment, accountUsedSystemBefore: accounts.usedSystemBefore, accountPreviousSystemName: accounts.previousSystemName, pipelineId: opportunities.pipelineId, stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey, pipelineStageName: customStage.name, stageChangedAt: opportunities.stageChangedAt, ownerUserId: opportunities.ownerUserId, ownerName: owner.name, createdByType: opportunities.createdByType, createdByName: creator.name, amount: opportunities.amount, planInterest: opportunities.planInterest, sourceOrigin: opportunities.sourceOrigin, currency: opportunities.currency, closedAt: opportunities.closedAt, estimatedCloseDate: opportunities.estimatedCloseDate, forecastCategory: opportunities.forecastCategory, lossReason: opportunities.lossReason, lossReasonCategory: opportunities.lossReasonCategory, nextAction: opportunities.nextAction, nextActionAt: opportunities.nextActionAt, createdAt: opportunities.createdAt, updatedAt: opportunities.updatedAt })
        .from(opportunities).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId))).leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId))).leftJoin(customStage, and(eq(customStage.organizationId, opportunities.organizationId), eq(customStage.pipelineId, opportunities.pipelineId), eq(customStage.key, opportunities.pipelineStageKey))).leftJoin(owner, eq(owner.id, opportunities.ownerUserId)).leftJoin(creator, eq(creator.id, opportunities.createdByUserId)).where(and(eq(opportunities.id, input.opportunityId), eq(opportunities.organizationId, input.organizationId))).limit(1);
      if (row) {
        const state = (value: typeof current | typeof row) => ({ pipelineId: value.pipelineId, stage: value.stage, pipelineStageKey: value.pipelineStageKey, ownerUserId: value.ownerUserId, amount: value.amount, currency: value.currency, closedAt: value.closedAt?.toISOString() ?? null, estimatedCloseDate: value.estimatedCloseDate, forecastCategory: value.forecastCategory, lossReason: value.lossReason, lossReasonCategory: value.lossReasonCategory, nextAction: value.nextAction, nextActionAt: value.nextActionAt?.toISOString() ?? null });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: detailsOnly ? 'opportunity.details_updated' : current.pipelineId === targetPipelineId ? 'opportunity.stage_changed' : 'opportunity.pipeline_changed', entityType: 'opportunity', entityId: updated.id, correlationId: input.correlationId, beforeState: state(current), afterState: state(row) });
      }
      return row ? mapOpportunity(row, true) : null;
    });
  }

  async updateNextAction(input: OpportunityNextActionUpdateRepositoryDto): Promise<true | 'terminal_opportunity' | 'changed' | null> {
    return database.transaction(async (transaction) => {
      const [current] = await transaction.select({ businessLineId: pipelines.businessLineId, ownerUserId: opportunities.ownerUserId, stage: opportunities.stage, nextAction: opportunities.nextAction, nextActionAt: opportunities.nextActionAt, updatedAt: opportunities.updatedAt })
        .from(opportunities).leftJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
        .where(and(eq(opportunities.organizationId, input.organizationId), eq(opportunities.id, input.opportunityId))).for('update', { of: [opportunities] }).limit(1);
      if (!current) return null;
      if (TERMINAL_OPPORTUNITY_STAGES.includes(current.stage)) return 'terminal_opportunity';
      if (!input.canManageAll && (current.ownerUserId !== input.actorUserId || !await this.lockLineMembership(transaction, input.organizationId, current.businessLineId, input.actorUserId))) return null;
      if (current.updatedAt.getTime() !== new Date(input.input.expectedUpdatedAt).getTime()) return 'changed';
      const nextActionAt = new Date(input.input.nextActionAt);
      if (current.nextAction === input.input.nextAction && current.nextActionAt?.getTime() === nextActionAt.getTime()) return true;
      const [updated] = await transaction.update(opportunities)
        .set({ nextAction: input.input.nextAction, nextActionAt, updatedAt: new Date() })
        .where(and(eq(opportunities.organizationId, input.organizationId), eq(opportunities.id, input.opportunityId))).returning({ id: opportunities.id });
      if (!updated) return null;
      await transaction.insert(auditEvents).values({
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        actorType: 'user',
        action: 'opportunity.next_action_updated',
        entityType: 'opportunity',
        entityId: updated.id,
        correlationId: input.correlationId,
        beforeState: { nextAction: current.nextAction, nextActionAt: current.nextActionAt?.toISOString() ?? null },
        afterState: { nextAction: input.input.nextAction, nextActionAt: nextActionAt.toISOString() },
      });
      return true;
    });
  }

  async history(input: OpportunityRepositoryHistoryDto): Promise<OpportunityHistoryRecordDto[]> {
    const rows = await database.select({ id: opportunityStageHistory.id, fromStage: opportunityStageHistory.fromStage, fromPipelineStageKey: opportunityStageHistory.fromPipelineStageKey, fromPipelineStageName: fromCustomStage.name, toStage: opportunityStageHistory.toStage, toPipelineStageKey: opportunityStageHistory.toPipelineStageKey, toPipelineStageName: toCustomStage.name, actorName: historyActor.name, reason: opportunityStageHistory.reason, occurredAt: opportunityStageHistory.occurredAt })
      .from(opportunityStageHistory).innerJoin(opportunities, and(eq(opportunities.id, opportunityStageHistory.opportunityId), eq(opportunities.organizationId, opportunityStageHistory.organizationId)))
      .innerJoin(pipelines, and(eq(pipelines.id, opportunities.pipelineId), eq(pipelines.organizationId, opportunities.organizationId)))
      .innerJoin(historyActor, eq(historyActor.id, opportunityStageHistory.actorUserId))
      .leftJoin(fromCustomStage, and(eq(fromCustomStage.organizationId, opportunityStageHistory.organizationId), eq(fromCustomStage.key, opportunityStageHistory.fromPipelineStageKey)))
      .leftJoin(toCustomStage, and(eq(toCustomStage.organizationId, opportunityStageHistory.organizationId), eq(toCustomStage.key, opportunityStageHistory.toPipelineStageKey)))
      .where(and(eq(opportunityStageHistory.organizationId, input.organizationId), eq(opportunityStageHistory.opportunityId, input.opportunityId), input.canManageAll ? undefined : and(input.canViewBusinessLine ? undefined : eq(opportunities.ownerUserId, input.userId), this.lineMembershipCondition(input.organizationId, input.userId)))).orderBy(desc(opportunityStageHistory.occurredAt));
    return rows.map((row) => new OpportunityHistoryRecordDto(row.id, row.fromStage, row.fromPipelineStageKey, row.fromPipelineStageName, row.toStage, row.toPipelineStageKey, row.toPipelineStageName, row.actorName, row.reason, row.occurredAt.toISOString()));
  }
  async timelineTasks(input: OpportunityRepositoryHistoryDto): Promise<OpportunityTimelineTaskDto[]> {
    const rows = await database.select({ id: tasks.id, title: tasks.title, type: tasks.type, status: tasks.status, dueAt: tasks.dueAt, completedAt: tasks.completedAt, createdAt: tasks.createdAt, actorName: taskCreator.name })
      .from(tasks)
      .innerJoin(opportunities, and(eq(opportunities.organizationId, tasks.organizationId), eq(opportunities.leadId, tasks.leadId)))
      .innerJoin(taskCreator, eq(taskCreator.id, tasks.createdByUserId))
      .where(and(eq(tasks.organizationId, input.organizationId), eq(opportunities.id, input.opportunityId), input.canManageAll ? undefined : and(input.canViewBusinessLine ? undefined : eq(opportunities.ownerUserId, input.userId), this.lineMembershipCondition(input.organizationId, input.userId))))
      .orderBy(desc(tasks.createdAt), desc(tasks.id)).limit(50);
    return rows.map((row) => new OpportunityTimelineTaskDto(row.id, row.title, row.type, row.status, row.dueAt.toISOString(), row.completedAt?.toISOString() ?? null, row.createdAt.toISOString(), row.actorName));
  }
  async handoffs(input: OpportunityRepositoryHistoryDto): Promise<OpportunityHandoffDto[]> {
    const rows = await database
      .select({ id: handoffs.id, status: handoffs.status, reason: handoffs.reason, requestedByName: handoffRequester.name, requestedByAgent: handoffs.requestedByAgent, closerName: handoffCloser.name, returnReason: handoffs.returnReason, requestedAt: handoffs.requestedAt, acceptedAt: handoffs.acceptedAt, returnedAt: handoffs.returnedAt })
      .from(handoffs)
      .innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
      .innerJoin(handoffRequester, eq(handoffRequester.id, handoffs.requestedByUserId))
      .leftJoin(handoffCloser, eq(handoffCloser.id, handoffs.acceptedByUserId))
      .where(and(eq(handoffs.organizationId, input.organizationId), eq(handoffs.opportunityId, input.opportunityId), input.canManageAll ? undefined : and(input.canViewBusinessLine ? undefined : eq(opportunities.ownerUserId, input.userId), this.lineMembershipCondition(input.organizationId, input.userId))))
      .orderBy(asc(handoffs.requestedAt));
    return rows.map((row) => new OpportunityHandoffDto(row.id, row.status, row.reason, row.requestedByName, row.requestedByAgent, row.closerName, row.returnReason, row.requestedAt.toISOString(), row.acceptedAt?.toISOString() ?? null, row.returnedAt?.toISOString() ?? null));
  }
}
