import { z } from 'zod';
import { TASK_TYPES } from '../leads/constants';

export const FOLLOW_UP_ACTION_VALUES = ['message', 'task'] as const;
export const FOLLOW_UP_STATUS_VALUES = ['active', 'paused', 'completed', 'stopped'] as const;
export const FOLLOW_UP_MAX_STEPS = 20;
export const FOLLOW_UP_MAX_TEMPLATE_LENGTH = 2000;
export const FOLLOW_UP_MAX_NAME_LENGTH = 100;
export const FOLLOW_UP_ERROR_CODE = {
  sequenceNotFound: 'FOLLOW_UP_SEQUENCE_NOT_FOUND',
  enrollmentNotFound: 'FOLLOW_UP_ENROLLMENT_NOT_FOUND',
  alreadyEnrolled: 'FOLLOW_UP_LEAD_ALREADY_ENROLLED',
} as const;

export const createSequenceStepSchema = z.object({
  stepOrder: z.number().int().min(1),
  delayDays: z.number().int().min(1).max(365),
  action: z.enum(FOLLOW_UP_ACTION_VALUES),
  messageTemplate: z.string().trim().min(1).max(FOLLOW_UP_MAX_TEMPLATE_LENGTH).optional(),
  taskTitle: z.string().trim().min(1).max(200).optional(),
  taskType: z.enum(TASK_TYPES).default('call'),
}).superRefine((input, ctx) => {
  if (input.action === 'message' && !input.messageTemplate) ctx.addIssue({ code: 'custom', path: ['messageTemplate'], message: 'Message template required for message steps.' });
  if (input.action === 'task' && !input.taskTitle) ctx.addIssue({ code: 'custom', path: ['taskTitle'], message: 'Task title required for task steps.' });
});
export type CreateSequenceStepDto = z.infer<typeof createSequenceStepSchema>;

export const createFollowUpSequenceSchema = z.object({
  name: z.string().trim().min(2).max(FOLLOW_UP_MAX_NAME_LENGTH),
  businessLineId: z.string().uuid().optional(),
  steps: z.array(createSequenceStepSchema).min(1).max(FOLLOW_UP_MAX_STEPS),
}).strict().superRefine((input, ctx) => {
  const orders = input.steps.map((s) => s.stepOrder);
  if (new Set(orders).size !== orders.length) ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Step orders must be unique within the sequence.' });
});
export type CreateFollowUpSequenceDto = z.infer<typeof createFollowUpSequenceSchema>;

export const enrollLeadSchema = z.object({
  sequenceId: z.string().uuid(),
  leadId: z.string().uuid(),
  conversationId: z.string().uuid().optional(),
  channelId: z.string().uuid().optional(),
}).strict();
export type EnrollLeadDto = z.infer<typeof enrollLeadSchema>;

export const listEnrollmentsSchema = z.object({
  leadId: z.string().uuid().optional(),
  sequenceId: z.string().uuid().optional(),
  status: z.enum(FOLLOW_UP_STATUS_VALUES).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  offset: z.coerce.number().int().min(0).default(0),
}).strict();
export type ListEnrollmentsDto = z.infer<typeof listEnrollmentsSchema>;

export class FollowUpSequenceStepDto {
  constructor(
    readonly id: string,
    readonly stepOrder: number,
    readonly delayDays: number,
    readonly action: (typeof FOLLOW_UP_ACTION_VALUES)[number],
    readonly messageTemplate: string | null,
    readonly taskTitle: string | null,
    readonly taskType: string,
  ) {}
}

export class FollowUpSequenceDto {
  constructor(
    readonly id: string,
    readonly organizationId: string,
    readonly businessLineId: string | null,
    readonly name: string,
    readonly isActive: boolean,
    readonly steps: FollowUpSequenceStepDto[],
    readonly createdAt: string,
    readonly updatedAt: string,
  ) {}
}

export class FollowUpEnrollmentDto {
  constructor(
    readonly id: string,
    readonly sequenceId: string,
    readonly sequenceName: string,
    readonly leadId: string,
    readonly accountName: string,
    readonly contactName: string | null,
    readonly conversationId: string | null,
    readonly channelId: string | null,
    readonly status: (typeof FOLLOW_UP_STATUS_VALUES)[number],
    readonly currentStep: number,
    readonly totalSteps: number,
    readonly nextStepAt: string | null,
    readonly createdAt: string,
  ) {}
}
