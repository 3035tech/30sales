import { ConflictException, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { database } from '../db';
import { accounts, followUpEnrollments, followUpSequenceSteps, followUpSequences, leadContacts, leads, messages, messagingChannels, people, tasks } from '../db/schema';
import { FOLLOW_UP_ERROR_CODE, type CreateFollowUpSequenceDto, type EnrollLeadDto, type ListEnrollmentsDto } from './follow-ups.dto';
import { FollowUpEnrollmentDto, FollowUpSequenceDto, FollowUpSequenceStepDto } from './follow-ups.dto';

const DATABASE_UNIQUE_VIOLATION_CODE = '23505';

@Injectable()
export class FollowUpsRepository {
  async listSequences(organizationId: string): Promise<FollowUpSequenceDto[]> {
    const seqs = await database
      .select()
      .from(followUpSequences)
      .where(and(eq(followUpSequences.organizationId, organizationId), eq(followUpSequences.isActive, true)))
      .orderBy(desc(followUpSequences.createdAt));

    if (seqs.length === 0) return [];

    const seqIds = seqs.map((s) => s.id);
    const stepRows = await database
      .select()
      .from(followUpSequenceSteps)
      .where(inArray(followUpSequenceSteps.sequenceId, seqIds))
      .orderBy(asc(followUpSequenceSteps.stepOrder));

    const stepsBySeq = new Map<string, typeof stepRows>();
    for (const step of stepRows) {
      const existing = stepsBySeq.get(step.sequenceId) ?? [];
      existing.push(step);
      stepsBySeq.set(step.sequenceId, existing);
    }

    return seqs.map((seq) => new FollowUpSequenceDto(
      seq.id,
      seq.organizationId,
      seq.businessLineId,
      seq.name,
      seq.isActive,
      (stepsBySeq.get(seq.id) ?? []).map((s) => new FollowUpSequenceStepDto(s.id, s.stepOrder, s.delayDays, s.action as 'message' | 'task', s.messageTemplate, s.taskTitle, s.taskType)),
      seq.createdAt.toISOString(),
      seq.updatedAt.toISOString(),
    ));
  }

  async createSequence(organizationId: string, userId: string, dto: CreateFollowUpSequenceDto): Promise<FollowUpSequenceDto> {
    const sortedSteps = [...dto.steps].sort((a, b) => a.stepOrder - b.stepOrder);

    return database.transaction(async (tx) => {
      const [seq] = await tx
        .insert(followUpSequences)
        .values({ organizationId, name: dto.name, businessLineId: dto.businessLineId ?? null, createdByUserId: userId })
        .returning();

      const stepValues = sortedSteps.map((s) => ({
        organizationId,
        sequenceId: seq.id,
        stepOrder: s.stepOrder,
        delayDays: s.delayDays,
        action: s.action,
        messageTemplate: s.messageTemplate ?? null,
        taskTitle: s.taskTitle ?? null,
        taskType: s.taskType,
      }));

      const insertedSteps = await tx.insert(followUpSequenceSteps).values(stepValues).returning();
      const steps = insertedSteps
        .sort((a, b) => a.stepOrder - b.stepOrder)
        .map((s) => new FollowUpSequenceStepDto(s.id, s.stepOrder, s.delayDays, s.action as 'message' | 'task', s.messageTemplate, s.taskTitle, s.taskType));

      return new FollowUpSequenceDto(seq.id, seq.organizationId, seq.businessLineId, seq.name, seq.isActive, steps, seq.createdAt.toISOString(), seq.updatedAt.toISOString());
    });
  }

  async deleteSequence(organizationId: string, sequenceId: string): Promise<boolean> {
    const result = await database
      .delete(followUpSequences)
      .where(and(eq(followUpSequences.id, sequenceId), eq(followUpSequences.organizationId, organizationId)))
      .returning({ id: followUpSequences.id });
    return result.length > 0;
  }

  async enrollLead(organizationId: string, userId: string, dto: EnrollLeadDto): Promise<FollowUpEnrollmentDto> {
    const steps = await database
      .select({ stepOrder: followUpSequenceSteps.stepOrder, delayDays: followUpSequenceSteps.delayDays, sequenceName: followUpSequences.name })
      .from(followUpSequenceSteps)
      .innerJoin(followUpSequences, and(eq(followUpSequences.id, followUpSequenceSteps.sequenceId), eq(followUpSequences.organizationId, followUpSequenceSteps.organizationId)))
      .where(and(eq(followUpSequenceSteps.sequenceId, dto.sequenceId), eq(followUpSequenceSteps.organizationId, organizationId)))
      .orderBy(asc(followUpSequenceSteps.stepOrder));

    if (!steps.length) throw new Error(FOLLOW_UP_ERROR_CODE.sequenceNotFound);

    const firstStep = steps[0];
    const nextStepAt = new Date(Date.now() + firstStep.delayDays * 24 * 60 * 60 * 1000);

    try {
      const [enrollment] = await database
        .insert(followUpEnrollments)
        .values({
          organizationId,
          sequenceId: dto.sequenceId,
          leadId: dto.leadId,
          conversationId: dto.conversationId ?? null,
          channelId: dto.channelId ?? null,
          enrolledByUserId: userId,
          status: 'active',
          currentStep: firstStep.stepOrder,
          nextStepAt,
        })
        .returning();

      const [leadInfo] = await database
        .select({ accountName: accounts.name, contactName: people.name })
        .from(leads)
        .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
        .leftJoin(people, and(eq(people.id, leads.personId), eq(people.organizationId, leads.organizationId)))
        .where(and(eq(leads.id, dto.leadId), eq(leads.organizationId, organizationId)))
        .limit(1);

      return new FollowUpEnrollmentDto(
        enrollment.id,
        enrollment.sequenceId,
        firstStep.sequenceName,
        enrollment.leadId,
        leadInfo?.accountName ?? '',
        leadInfo?.contactName ?? null,
        enrollment.conversationId,
        enrollment.channelId,
        enrollment.status as 'active',
        enrollment.currentStep,
        steps.length,
        enrollment.nextStepAt?.toISOString() ?? null,
        enrollment.createdAt.toISOString(),
      );
    } catch (error: unknown) {
      if ((error as { code?: string }).code === DATABASE_UNIQUE_VIOLATION_CODE) {
        throw new ConflictException({ code: FOLLOW_UP_ERROR_CODE.alreadyEnrolled, message: 'This lead is already actively enrolled in this sequence.' });
      }
      throw error;
    }
  }

  async listEnrollments(organizationId: string, dto: ListEnrollmentsDto): Promise<{ data: FollowUpEnrollmentDto[]; total: number }> {
    const conditions = [eq(followUpEnrollments.organizationId, organizationId)];
    if (dto.leadId) conditions.push(eq(followUpEnrollments.leadId, dto.leadId));
    if (dto.sequenceId) conditions.push(eq(followUpEnrollments.sequenceId, dto.sequenceId));
    if (dto.status) conditions.push(eq(followUpEnrollments.status, dto.status));

    const [{ total }] = await database
      .select({ total: count() })
      .from(followUpEnrollments)
      .where(and(...conditions));

    const rows = await database
      .select({
        enrollment: followUpEnrollments,
        sequenceName: followUpSequences.name,
        totalSteps: count(followUpSequenceSteps.id),
        accountName: accounts.name,
        contactName: people.name,
      })
      .from(followUpEnrollments)
      .innerJoin(followUpSequences, and(eq(followUpSequences.id, followUpEnrollments.sequenceId), eq(followUpSequences.organizationId, followUpEnrollments.organizationId)))
      .leftJoin(followUpSequenceSteps, and(eq(followUpSequenceSteps.sequenceId, followUpEnrollments.sequenceId), eq(followUpSequenceSteps.organizationId, followUpEnrollments.organizationId)))
      .innerJoin(leads, and(eq(leads.id, followUpEnrollments.leadId), eq(leads.organizationId, followUpEnrollments.organizationId)))
      .innerJoin(accounts, and(eq(accounts.id, leads.accountId), eq(accounts.organizationId, leads.organizationId)))
      .leftJoin(people, and(eq(people.id, leads.personId), eq(people.organizationId, leads.organizationId)))
      .where(and(...conditions))
      .groupBy(followUpEnrollments.id, followUpSequences.name, accounts.name, people.name)
      .orderBy(desc(followUpEnrollments.createdAt))
      .limit(dto.limit)
      .offset(dto.offset);

    return {
      data: rows.map((r) => new FollowUpEnrollmentDto(
        r.enrollment.id,
        r.enrollment.sequenceId,
        r.sequenceName,
        r.enrollment.leadId,
        r.accountName,
        r.contactName,
        r.enrollment.conversationId,
        r.enrollment.channelId,
        r.enrollment.status as 'active' | 'paused' | 'completed' | 'stopped',
        r.enrollment.currentStep,
        r.totalSteps,
        r.enrollment.nextStepAt?.toISOString() ?? null,
        r.enrollment.createdAt.toISOString(),
      )),
      total,
    };
  }

  async stopEnrollment(organizationId: string, enrollmentId: string): Promise<boolean> {
    const result = await database
      .update(followUpEnrollments)
      .set({ status: 'stopped', nextStepAt: null, updatedAt: new Date() })
      .where(and(eq(followUpEnrollments.id, enrollmentId), eq(followUpEnrollments.organizationId, organizationId)))
      .returning({ id: followUpEnrollments.id });
    return result.length > 0;
  }

  async prepareNextStep() {
    const [row] = await database
      .select({
        enrollmentId: followUpEnrollments.id,
        organizationId: followUpEnrollments.organizationId,
        leadId: followUpEnrollments.leadId,
        conversationId: followUpEnrollments.conversationId,
        channelId: followUpEnrollments.channelId,
        enrolledByUserId: followUpEnrollments.enrolledByUserId,
        currentStep: followUpEnrollments.currentStep,
        lastSentAt: followUpEnrollments.lastSentAt,
        sequenceId: followUpEnrollments.sequenceId,
        stepAction: followUpSequenceSteps.action,
        stepMessageTemplate: followUpSequenceSteps.messageTemplate,
        stepTaskTitle: followUpSequenceSteps.taskTitle,
        stepTaskType: followUpSequenceSteps.taskType,
        channelProviderChannelId: messagingChannels.providerChannelId,
        channelProvider: messagingChannels.provider,
        channelCredentialsCiphertext: messagingChannels.credentialsCiphertext,
        channelCredentialsIv: messagingChannels.credentialsIv,
        channelCredentialsAuthTag: messagingChannels.credentialsAuthTag,
        contactPhone: people.phone,
        contactName: people.name,
        contactEmail: people.email,
        accountName: accounts.name,
      })
      .from(followUpEnrollments)
      .innerJoin(followUpSequenceSteps, and(
        eq(followUpSequenceSteps.sequenceId, followUpEnrollments.sequenceId),
        eq(followUpSequenceSteps.organizationId, followUpEnrollments.organizationId),
        eq(followUpSequenceSteps.stepOrder, followUpEnrollments.currentStep),
      ))
      .leftJoin(messagingChannels, and(
        eq(messagingChannels.organizationId, followUpEnrollments.organizationId),
        sql`${messagingChannels.id} = ${followUpEnrollments.channelId}`,
      ))
      .leftJoin(leadContacts, and(
        eq(leadContacts.leadId, followUpEnrollments.leadId),
        eq(leadContacts.organizationId, followUpEnrollments.organizationId),
        eq(leadContacts.isPrimary, true),
      ))
      .leftJoin(people, and(
        eq(people.id, leadContacts.personId),
        eq(people.organizationId, followUpEnrollments.organizationId),
      ))
      .leftJoin(leads, and(
        eq(leads.id, followUpEnrollments.leadId),
        eq(leads.organizationId, followUpEnrollments.organizationId),
      ))
      .leftJoin(accounts, and(
        eq(accounts.id, leads.accountId),
        eq(accounts.organizationId, leads.organizationId),
      ))
      .where(and(
        eq(followUpEnrollments.status, 'active'),
        isNotNull(followUpEnrollments.nextStepAt),
        lte(followUpEnrollments.nextStepAt, sql`now()`),
      ))
      .orderBy(asc(followUpEnrollments.nextStepAt))
      .limit(1);

    return row ?? null;
  }

  async getRecentMessages(conversationId: string, organizationId: string, limit: number): Promise<{ direction: string; body: string | null; occurredAt: Date }[]> {
    const rows = await database
      .select({ direction: messages.direction, body: messages.bodyText, occurredAt: messages.occurredAt })
      .from(messages)
      .where(and(
        eq(messages.conversationId, conversationId),
        eq(messages.organizationId, organizationId),
        isNotNull(messages.bodyText),
      ))
      .orderBy(desc(messages.occurredAt))
      .limit(limit);
    return rows;
  }

  async hasInboundReplySince(conversationId: string, organizationId: string, since: Date): Promise<boolean> {
    const [result] = await database
      .select({ id: messages.id })
      .from(messages)
      .where(and(
        eq(messages.conversationId, conversationId),
        eq(messages.organizationId, organizationId),
        eq(messages.direction, 'inbound'),
        gt(messages.occurredAt, since),
      ))
      .limit(1);
    return !!result;
  }

  async pauseEnrollment(enrollmentId: string, organizationId: string): Promise<void> {
    await database
      .update(followUpEnrollments)
      .set({ status: 'paused', nextStepAt: null, updatedAt: new Date() })
      .where(and(eq(followUpEnrollments.id, enrollmentId), eq(followUpEnrollments.organizationId, organizationId)));
  }

  async advanceEnrollment(enrollmentId: string, organizationId: string, executedStepOrder: number, sentAt: Date): Promise<void> {
    const [nextStep] = await database
      .select({ stepOrder: followUpSequenceSteps.stepOrder, delayDays: followUpSequenceSteps.delayDays })
      .from(followUpSequenceSteps)
      .innerJoin(followUpEnrollments, and(
        eq(followUpEnrollments.id, enrollmentId),
        eq(followUpEnrollments.organizationId, organizationId),
        eq(followUpSequenceSteps.sequenceId, followUpEnrollments.sequenceId),
      ))
      .where(and(
        eq(followUpSequenceSteps.organizationId, organizationId),
        gt(followUpSequenceSteps.stepOrder, executedStepOrder),
      ))
      .orderBy(asc(followUpSequenceSteps.stepOrder))
      .limit(1);

    if (nextStep) {
      const nextStepAt = new Date(sentAt.getTime() + nextStep.delayDays * 24 * 60 * 60 * 1000);
      await database
        .update(followUpEnrollments)
        .set({ currentStep: nextStep.stepOrder, nextStepAt, lastSentAt: sentAt, updatedAt: new Date() })
        .where(and(eq(followUpEnrollments.id, enrollmentId), eq(followUpEnrollments.organizationId, organizationId)));
    } else {
      await database
        .update(followUpEnrollments)
        .set({ status: 'completed', nextStepAt: null, lastSentAt: sentAt, updatedAt: new Date() })
        .where(and(eq(followUpEnrollments.id, enrollmentId), eq(followUpEnrollments.organizationId, organizationId)));
    }
  }

  async createTaskForStep(params: { organizationId: string; leadId: string; enrolledByUserId: string; taskTitle: string; taskType: string }): Promise<void> {
    const dueAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await database
      .insert(tasks)
      .values({
        organizationId: params.organizationId,
        leadId: params.leadId,
        title: params.taskTitle,
        type: params.taskType as typeof tasks.$inferInsert['type'],
        dueAt,
        status: 'open',
        createdByUserId: params.enrolledByUserId,
      });
  }

}

