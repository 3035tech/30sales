import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, exists, ilike, inArray, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { database } from '../db';
import { accounts, auditEvents, businessLineMembers, businessLines, closerEvents, conversations, handoffHistory, handoffs, leadStatusHistory, leads, opportunities, opportunityStageHistory, people, tasks, userNotifications } from '../db/schema';
import { member as authMember, user } from '../db/auth-schema';
import { handoffStatusSchema, HandoffPageDto, HandoffRecordDto, HandoffRepositoryAcceptDto, HandoffRepositoryCreateDto, HandoffRepositoryListDto, HandoffRepositoryReturnDto } from './handoffs.dto';
import { findLineDefaultPipelineId } from '../opportunities/line-default-pipeline';

const requester = alias(user, 'handoff_requester');
const closer = alias(user, 'handoff_closer');
type HandoffRow = { id: string; opportunityId: string; conversationId: string | null; leadId: string; opportunityName: string; accountName: string; contactName: string | null; status: string; reason: string; evidence: string; confirmedFacts: string[]; unknowns: string[]; nextStep: string; nextStepAt: Date; requestedByName: string; closerName: string | null; returnReason: string | null; requestedAt: Date; acceptedAt: Date | null; firstActivityAt: Date | string | null };
function toIsoTimestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid first customer activity timestamp returned by database.');
  return date.toISOString();
}
function mapHandoff(row: HandoffRow): HandoffRecordDto {
  return new HandoffRecordDto(row.id, row.opportunityId, row.conversationId, row.leadId, row.opportunityName, row.accountName, row.contactName, handoffStatusSchema.parse(row.status), row.reason, row.evidence, row.confirmedFacts, row.unknowns, row.nextStep, row.nextStepAt.toISOString(), row.requestedByName, row.closerName, row.returnReason, row.requestedAt.toISOString(), row.acceptedAt?.toISOString() ?? null, row.firstActivityAt ? toIsoTimestamp(row.firstActivityAt) : null);
}

function leadLineMembershipCondition(organizationId: string, userId: string, canManageAll: boolean): SQL | undefined {
  if (canManageAll) return undefined;
  return exists(database.select({ memberId: businessLineMembers.memberId }).from(businessLineMembers)
    .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
    .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
    .where(and(eq(businessLineMembers.organizationId, organizationId), eq(businessLineMembers.businessLineId, leads.businessLineId), eq(authMember.userId, userId), eq(businessLines.status, 'active'))));
}

function handoffLineMembershipCondition(organizationId: string, userId: string, canManageAll: boolean): SQL | undefined {
  if (canManageAll) return undefined;
  return exists(database.select({ opportunityId: opportunities.id }).from(opportunities)
    .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
    .innerJoin(businessLineMembers, and(eq(businessLineMembers.businessLineId, leads.businessLineId), eq(businessLineMembers.organizationId, leads.organizationId)))
    .innerJoin(authMember, and(eq(authMember.id, businessLineMembers.memberId), eq(authMember.organizationId, businessLineMembers.organizationId)))
    .innerJoin(businessLines, and(eq(businessLines.id, businessLineMembers.businessLineId), eq(businessLines.organizationId, businessLineMembers.organizationId)))
    .where(and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, organizationId), eq(authMember.userId, userId), eq(businessLines.status, 'active'))));
}

const firstCustomerActivityAt = sql<Date | string | null>`(
  select min(first_activity.occurred_at) from (
    select a.occurred_at from activities a
    where a.organization_id = ${handoffs.organizationId}
      and a.opportunity_id = ${handoffs.opportunityId}
      and a.type in ('call', 'meeting', 'email', 'message')
      and a.occurred_at >= ${handoffs.acceptedAt}
    union all
    select m.occurred_at from messages m
    inner join conversations c on c.id = m.conversation_id and c.organization_id = m.organization_id
    where c.organization_id = ${handoffs.organizationId}
      and c.opportunity_id = ${handoffs.opportunityId}
      and m.direction = 'outbound' and m.actor_type = 'user'
      and m.delivery_state in ('accepted', 'delivered', 'read')
      and m.occurred_at >= ${handoffs.acceptedAt}
  ) first_activity
)`;
const handoffRecordSelection = {
  id: handoffs.id, opportunityId: handoffs.opportunityId, leadId: opportunities.leadId,
  conversationId: sql<string | null>`(select ${conversations.id} from conversations where ${conversations.organizationId} = ${handoffs.organizationId} and ${conversations.opportunityId} = ${handoffs.opportunityId} order by ${conversations.updatedAt} desc, ${conversations.id} desc limit 1)`,
  opportunityName: opportunities.name, accountName: accounts.name, contactName: people.name,
  status: handoffs.status, reason: handoffs.reason, evidence: handoffs.evidence,
  confirmedFacts: handoffs.confirmedFacts, unknowns: handoffs.unknowns, nextStep: handoffs.nextStep,
  nextStepAt: handoffs.nextStepAt,
  requestedByName: sql<string>`case when ${handoffs.requestedByAgent} then 'Assistant' else ${requester.name} end`,
  closerName: closer.name, returnReason: handoffs.returnReason, requestedAt: handoffs.requestedAt,
  acceptedAt: handoffs.acceptedAt, firstActivityAt: firstCustomerActivityAt,
};

function handoffConditions(input: HandoffRepositoryListDto): SQL[] {
  const conditions: SQL[] = [eq(handoffs.organizationId, input.organizationId)];
  const lineAccess = handoffLineMembershipCondition(input.organizationId, input.userId, input.canManageAll);
  if (lineAccess) conditions.push(lineAccess);
  if (input.query.handoffId) conditions.push(eq(handoffs.id, input.query.handoffId));
  else conditions.push(eq(handoffs.status, input.query.status));
  if (input.query.businessLineId) conditions.push(eq(leads.businessLineId, input.query.businessLineId));
  if (!input.canManageAll) {
    const allowedStatuses: SQL[] = [and(eq(handoffs.requestedByUserId, input.userId), eq(handoffs.status, 'requested'))!];
    if (input.isCloser) allowedStatuses.push(eq(handoffs.status, 'requested'));
    allowedStatuses.push(and(eq(handoffs.acceptedByUserId, input.userId), inArray(handoffs.status, ['accepted', 'returned']))!);
    conditions.push(or(...allowedStatuses)!);
  }
  if (input.query.search) {
    const pattern = `%${input.query.search.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push(or(ilike(accounts.name, pattern), ilike(people.name, pattern), ilike(opportunities.name, pattern), ilike(handoffs.reason, pattern), ilike(handoffs.nextStep, pattern))!);
  }
  return conditions;
}

@Injectable()
export class HandoffsRepository {
  private async getRecord(organizationId: string, handoffId: string): Promise<HandoffRecordDto | null> {
    const [row] = await database.select(handoffRecordSelection)
      .from(handoffs).innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
      .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
      .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
      .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
      .innerJoin(requester, eq(requester.id, handoffs.requestedByUserId)).leftJoin(closer, eq(closer.id, handoffs.acceptedByUserId))
      .where(and(eq(handoffs.id, handoffId), eq(handoffs.organizationId, organizationId))).limit(1);
    return row ? mapHandoff(row) : null;
  }

  async list(input: HandoffRepositoryListDto): Promise<HandoffRecordDto[]> {
    return this.findRows(input);
  }

  async listPage(input: HandoffRepositoryListDto): Promise<HandoffPageDto> {
    const conditions = handoffConditions(input);
    const [data, [result]] = await Promise.all([
      this.findRows(input),
      database.select({ total: count() }).from(handoffs)
        .innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
        .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
        .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
        .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
        .where(and(...conditions)),
    ]);
    const total = result?.total ?? 0;
    return new HandoffPageDto(data, { limit: input.query.limit, offset: input.query.offset, total, hasNextPage: input.query.offset + data.length < total });
  }

  private async findRows(input: HandoffRepositoryListDto): Promise<HandoffRecordDto[]> {
    const sortColumn = input.query.sortBy === 'accountName' ? accounts.name : input.query.sortBy === 'contactName' ? people.name : input.query.sortBy === 'nextStepAt' ? handoffs.nextStepAt : handoffs.requestedAt;
    const primaryOrder = input.query.sortDirection === 'asc' ? asc(sortColumn) : desc(sortColumn);
    const tieOrder = input.query.sortDirection === 'asc' ? asc(handoffs.id) : desc(handoffs.id);
    const rows = await database.select(handoffRecordSelection)
      .from(handoffs).innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
      .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
      .innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId)))
      .leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId)))
      .innerJoin(requester, eq(requester.id, handoffs.requestedByUserId)).leftJoin(closer, eq(closer.id, handoffs.acceptedByUserId))
      .where(and(...handoffConditions(input)))
      .orderBy(primaryOrder, tieOrder).limit(input.query.limit).offset(input.query.offset);
    return rows.map(mapHandoff);
  }

  async create(input: HandoffRepositoryCreateDto): Promise<HandoffRecordDto | 'business_line_pipeline_unavailable' | null> {
    return database.transaction(async (transaction) => {
      const [lead] = await transaction.select({ id: leads.id, status: leads.status, accountId: leads.accountId, personId: leads.personId, businessLineId: leads.businessLineId, accountName: accounts.name, studentCount: accounts.studentCount, employeeCount: accounts.employeeCount })
        .from(leads).innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .where(and(eq(leads.id, input.input.leadId), eq(leads.organizationId, input.organizationId), leadLineMembershipCondition(input.organizationId, input.actorUserId, input.canManageAll))).for('update', { of: leads }).limit(1);
      if (!lead || !['responded', 'converted_to_sdr'].includes(lead.status)) return null;
      const [activeHandoff] = await transaction.select({ id: handoffs.id }).from(handoffs)
        .innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
        .where(and(eq(handoffs.organizationId, input.organizationId), eq(opportunities.leadId, lead.id), inArray(handoffs.status, ['requested', 'accepted']))).limit(1);
      if (activeHandoff) return null;
      const [existingOpportunity] = await transaction.select({ id: opportunities.id }).from(opportunities).where(and(eq(opportunities.organizationId, input.organizationId), eq(opportunities.leadId, lead.id))).limit(1);
      let opportunityId = existingOpportunity?.id;
      if (!opportunityId) {
        const pipelineId = await findLineDefaultPipelineId(transaction, input.organizationId, lead.businessLineId);
        if (!pipelineId) return 'business_line_pipeline_unavailable';
        const [opportunity] = await transaction.insert(opportunities).values({ organizationId: input.organizationId, leadId: lead.id, accountId: lead.accountId, primaryPersonId: lead.personId, pipelineId, createdByType: 'human', studentCountSnapshot: lead.studentCount, employeeCountSnapshot: lead.employeeCount, name: `${lead.accountName} — ${input.input.reason.slice(0, 120)}`, nextAction: input.input.nextStep, nextActionAt: new Date(input.input.nextStepAt), createdByUserId: input.actorUserId }).returning({ id: opportunities.id });
        opportunityId = opportunity.id;
        await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId, fromStage: null, fromPipelineStageKey: null, toStage: 'qualification', toPipelineId: pipelineId, toPipelineStageKey: null, actorUserId: input.actorUserId, reason: 'Opportunity created from a qualified handoff.' });
        await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'opportunity.created', entityType: 'opportunity', entityId: opportunityId, correlationId: input.correlationId, afterState: { stage: 'qualification', pipelineId, businessLineId: lead.businessLineId, source: 'handoff' } });
      } else {
        await transaction.update(opportunities).set({ nextAction: input.input.nextStep, nextActionAt: new Date(input.input.nextStepAt), updatedAt: new Date() }).where(and(eq(opportunities.id, opportunityId), eq(opportunities.organizationId, input.organizationId)));
      }
      const [handoff] = await transaction.insert(handoffs).values({ organizationId: input.organizationId, opportunityId, reason: input.input.reason, evidence: input.input.evidence, confirmedFacts: input.input.confirmedFacts, unknowns: input.input.unknowns, nextStep: input.input.nextStep, nextStepAt: new Date(input.input.nextStepAt), requestedByUserId: input.actorUserId }).returning({ id: handoffs.id });
      await transaction.insert(handoffHistory).values({ organizationId: input.organizationId, handoffId: handoff.id, event: 'requested', actorUserId: input.actorUserId, note: input.input.reason });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'handoff.requested', entityType: 'handoff', entityId: handoff.id, correlationId: input.correlationId, afterState: { status: 'requested', opportunityId } });
      if (lead.status === 'responded') {
        await transaction.update(leads).set({ status: 'converted_to_sdr', updatedAt: new Date() }).where(and(eq(leads.id, lead.id), eq(leads.organizationId, input.organizationId), eq(leads.status, 'responded')));
        await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: lead.id, fromStatus: 'responded', toStatus: 'converted_to_sdr', changedByUserId: input.actorUserId });
      }
      const [row] = await transaction.select(handoffRecordSelection)
        .from(handoffs).innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId))).innerJoin(accounts, and(eq(accounts.id, opportunities.accountId), eq(accounts.organizationId, opportunities.organizationId))).leftJoin(people, and(eq(people.id, opportunities.primaryPersonId), eq(people.organizationId, opportunities.organizationId))).innerJoin(requester, eq(requester.id, handoffs.requestedByUserId)).leftJoin(closer, eq(closer.id, handoffs.acceptedByUserId)).where(and(eq(handoffs.id, handoff.id), eq(handoffs.organizationId, input.organizationId))).limit(1);
      return row ? mapHandoff(row) : null;
    });
  }

  async accept(input: HandoffRepositoryAcceptDto): Promise<HandoffRecordDto | null> {
    const acceptedAt = new Date();
    const updated = await database.transaction(async (transaction) => {
      const [handoff] = await transaction.update(handoffs).set({ status: 'accepted', acceptedByUserId: input.actorUserId, acceptedAt, updatedAt: acceptedAt }).where(and(eq(handoffs.id, input.handoffId), eq(handoffs.organizationId, input.organizationId), eq(handoffs.status, 'requested'), handoffLineMembershipCondition(input.organizationId, input.actorUserId, input.canManageAll))).returning({ id: handoffs.id, opportunityId: handoffs.opportunityId, requestedByUserId: handoffs.requestedByUserId });
      if (!handoff) return null;
      const [opportunity] = await transaction.select({ stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey }).from(opportunities).where(and(eq(opportunities.id, handoff.opportunityId), eq(opportunities.organizationId, input.organizationId))).for('update', { of: opportunities }).limit(1);
      await transaction.update(opportunities).set({ ownerUserId: input.actorUserId, stage: 'closer_contact_pending', pipelineStageKey: null, stageChangedAt: acceptedAt, updatedAt: acceptedAt }).where(and(eq(opportunities.id, handoff.opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId: handoff.opportunityId, fromStage: opportunity?.stage ?? null, fromPipelineStageKey: opportunity?.pipelineStageKey ?? null, toStage: 'closer_contact_pending', toPipelineStageKey: null, actorUserId: input.actorUserId, reason: 'Closer accepted the handoff.' });
      await transaction.insert(handoffHistory).values({ organizationId: input.organizationId, handoffId: handoff.id, event: 'accepted', actorUserId: input.actorUserId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'handoff.accepted', entityType: 'handoff', entityId: handoff.id, correlationId: input.correlationId, beforeState: { status: 'requested' }, afterState: { status: 'accepted', opportunityId: handoff.opportunityId } });
      const [requesterMembership] = await transaction.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, handoff.requestedByUserId))).limit(1);
      if (requesterMembership) await transaction.insert(userNotifications).values({ organizationId: input.organizationId, recipientUserId: handoff.requestedByUserId, handoffId: handoff.id, notificationType: 'handoff_accepted', idempotencyKey: `handoff-accepted:${handoff.id}:${handoff.requestedByUserId}` }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      const [conversation] = await transaction.update(conversations).set({ ownerUserId: input.actorUserId, automationMode: 'human', status: 'open', updatedAt: acceptedAt })
        .where(and(eq(conversations.organizationId, input.organizationId), eq(conversations.opportunityId, handoff.opportunityId))).returning({ id: conversations.id });
      if (conversation) await transaction.execute(sql`select pg_notify('sales_inbox_updates', ${JSON.stringify({ organizationId: input.organizationId, conversationId: conversation.id, occurredAt: acceptedAt.toISOString() })})`);
      await transaction.update(closerEvents).set({ status: 'resolved', resolvedAt: acceptedAt, updatedAt: acceptedAt })
        .where(and(eq(closerEvents.organizationId, input.organizationId), eq(closerEvents.opportunityId, handoff.opportunityId), inArray(closerEvents.eventType, ['qualified_handoff', 'human_requested']), inArray(closerEvents.status, ['new', 'acknowledged', 'snoozed'])));
      return handoff;
    });
    return updated ? this.getRecord(input.organizationId, updated.id) : null;
  }

  async returnToSdr(input: HandoffRepositoryReturnDto): Promise<HandoffRecordDto | null> {
    const returnedAt = new Date();
    const returnedId = await database.transaction(async (transaction) => {
      const [existing] = await transaction.select({ id: handoffs.id, opportunityId: handoffs.opportunityId, leadId: opportunities.leadId, requestedByUserId: handoffs.requestedByUserId, stage: opportunities.stage, pipelineStageKey: opportunities.pipelineStageKey })
        .from(handoffs).innerJoin(opportunities, and(eq(opportunities.id, handoffs.opportunityId), eq(opportunities.organizationId, handoffs.organizationId)))
        .innerJoin(leads, and(eq(leads.id, opportunities.leadId), eq(leads.organizationId, opportunities.organizationId)))
        .where(and(eq(handoffs.id, input.handoffId), eq(handoffs.organizationId, input.organizationId), eq(handoffs.status, 'accepted'), input.canManageAll ? undefined : eq(handoffs.acceptedByUserId, input.actorUserId), leadLineMembershipCondition(input.organizationId, input.actorUserId, input.canManageAll))).for('update', { of: handoffs }).limit(1);
      if (!existing) return null;
      await transaction.update(handoffs).set({ status: 'returned', returnReason: input.input.reason, nextStep: input.input.nextStep, nextStepAt: new Date(input.input.dueAt), updatedAt: returnedAt, returnedAt }).where(and(eq(handoffs.id, existing.id), eq(handoffs.organizationId, input.organizationId), eq(handoffs.status, 'accepted')));
      await transaction.update(opportunities).set({ ownerUserId: null, stage: 'qualification', pipelineStageKey: null, stageChangedAt: returnedAt, updatedAt: returnedAt }).where(and(eq(opportunities.id, existing.opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.insert(opportunityStageHistory).values({ organizationId: input.organizationId, opportunityId: existing.opportunityId, fromStage: existing.stage, fromPipelineStageKey: existing.pipelineStageKey, toStage: 'qualification', toPipelineStageKey: null, actorUserId: input.actorUserId, reason: input.input.reason });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'opportunity.stage_changed', entityType: 'opportunity', entityId: existing.opportunityId, correlationId: input.correlationId, beforeState: { stage: existing.stage }, afterState: { stage: 'qualification', ownerUserId: null } });
      await transaction.update(leads).set({ status: 'responded', updatedAt: returnedAt }).where(and(eq(leads.id, existing.leadId), eq(leads.organizationId, input.organizationId), eq(leads.status, 'converted_to_sdr')));
      await transaction.insert(leadStatusHistory).values({ organizationId: input.organizationId, leadId: existing.leadId, fromStatus: 'converted_to_sdr', toStatus: 'responded', changedByUserId: input.actorUserId });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'lead.status_changed', entityType: 'lead', entityId: existing.leadId, correlationId: input.correlationId, beforeState: { status: 'converted_to_sdr' }, afterState: { status: 'responded', source: 'handoff_return' } });
      const dueAt = new Date(input.input.dueAt);
      const [task] = await transaction.insert(tasks).values({ organizationId: input.organizationId, leadId: existing.leadId, title: input.input.nextStep, dueAt, type: 'follow_up', status: 'open', createdByUserId: input.actorUserId, assignedToUserId: existing.requestedByUserId }).returning({ id: tasks.id });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'task.created', entityType: 'task', entityId: task.id, correlationId: input.correlationId, afterState: { status: 'open', dueAt: dueAt.toISOString(), source: 'handoff_return' } });
      await transaction.update(leads).set({ nextActionAt: sql`least(coalesce(${leads.nextActionAt}, ${dueAt}), ${dueAt})`, updatedAt: returnedAt }).where(and(eq(leads.id, existing.leadId), eq(leads.organizationId, input.organizationId)));
      await transaction.update(opportunities).set({ nextAction: input.input.nextStep, nextActionAt: dueAt, updatedAt: returnedAt }).where(and(eq(opportunities.id, existing.opportunityId), eq(opportunities.organizationId, input.organizationId)));
      await transaction.insert(handoffHistory).values({ organizationId: input.organizationId, handoffId: existing.id, event: 'returned', actorUserId: input.actorUserId, note: input.input.reason });
      await transaction.insert(auditEvents).values({ organizationId: input.organizationId, actorUserId: input.actorUserId, actorType: 'user', action: 'handoff.returned', entityType: 'handoff', entityId: existing.id, correlationId: input.correlationId, beforeState: { status: 'accepted' }, afterState: { status: 'returned' } });
      const [requesterMembership] = await transaction.select({ userId: authMember.userId }).from(authMember).where(and(eq(authMember.organizationId, input.organizationId), eq(authMember.userId, existing.requestedByUserId))).limit(1);
      if (requesterMembership) await transaction.insert(userNotifications).values({ organizationId: input.organizationId, recipientUserId: existing.requestedByUserId, handoffId: existing.id, notificationType: 'handoff_returned', idempotencyKey: `handoff-returned:${existing.id}:${existing.requestedByUserId}` }).onConflictDoNothing({ target: [userNotifications.organizationId, userNotifications.recipientUserId, userNotifications.idempotencyKey] });
      return existing.id;
    });
    return returnedId ? this.getRecord(input.organizationId, returnedId) : null;
  }
}
