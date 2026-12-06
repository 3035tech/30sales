import { z } from 'zod';

export const closerEventTypeValues = ['qualified_handoff', 'human_requested', 'buying_intent', 'closer_question', 'lead_replied_after_handoff', 'interpretation_failure'] as const;
export const closerEventSlaPoliciesInputSchema = z.object({
  policies: z.array(z.object({ eventType: z.enum(closerEventTypeValues), targetMinutes: z.number().int().min(1).max(10080).nullable(), escalateToManagers: z.boolean() }).strict()).max(closerEventTypeValues.length),
}).strict()
  .refine((input) => new Set(input.policies.map((policy) => policy.eventType)).size === input.policies.length, { message: 'SLA policy event types must be unique.' })
  .refine((input) => input.policies.every((policy) => policy.targetMinutes !== null || !policy.escalateToManagers), { message: 'Manager escalation requires an SLA target.' });
export type CloserEventSlaPoliciesInputDto = z.infer<typeof closerEventSlaPoliciesInputSchema>;

export const listCloserEventsSchema = z.object({ businessLineId: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict();
export type ListCloserEventsQueryDto = z.infer<typeof listCloserEventsSchema>;
export const closerQueueSortKeyValues = ['priority', 'account', 'event', 'deadline'] as const;
export const closerQueueKindValues = ['handoff', 'awaiting_first_activity', 'lead_reply', 'overdue', 'no_action', 'task', 'unread_conversation', 'conversation_events', 'open_tasks', 'unread_conversations'] as const;
export const closerQueueWorkKindValues = ['handoff', 'awaiting_first_activity', 'lead_reply', 'overdue', 'no_action', 'task', 'unread_conversation'] as const;
export const listCloserQueueSchema = z.object({ businessLineId: z.string().uuid().optional(), kind: z.enum(closerQueueKindValues).optional(), search: z.string().trim().max(200).default(''), sortBy: z.enum(closerQueueSortKeyValues).default('priority'), sortDirection: z.enum(['asc', 'desc']).default('asc'), limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict();
export type ListCloserQueueQueryDto = z.infer<typeof listCloserQueueSchema>;
export const listCloserSlaNotificationsSchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) }).strict();
export type ListCloserSlaNotificationsQueryDto = z.infer<typeof listCloserSlaNotificationsSchema>;
export const closerEventActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('acknowledge') }).strict(),
  z.object({ action: z.literal('snooze'), snoozedUntil: z.string().datetime({ offset: true }) }).strict(),
  z.object({ action: z.literal('reassign'), assignedToUserId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('resolve') }).strict(),
]);
export type CloserEventActionInputDto = z.infer<typeof closerEventActionSchema>;
export class CloserEventsListDto { constructor(readonly organizationId: string, readonly userId: string, readonly canManageAll: boolean, readonly query: ListCloserEventsQueryDto, readonly accessibleBusinessLineIds: string[] | null) {} }
export class CloserEventDto {
  constructor(readonly id: string, readonly eventType: string, readonly priority: string, readonly status: string, readonly conversationId: string, readonly opportunityId: string, readonly assignedToUserId: string, readonly accountName: string | null, readonly contactName: string | null, readonly summary: string, readonly evidence: string | null, readonly occurredAt: string, readonly dueAt: string | null, readonly acknowledgedAt: string | null, readonly snoozedUntil: string | null) {}
}
export class CloserEventSlaPolicyDto { constructor(readonly eventType: string, readonly targetMinutes: number | null, readonly escalateToManagers = false) {} }
export class CloserEventSlaSettingsDto { constructor(readonly policies: CloserEventSlaPolicyDto[], readonly canManage: boolean) {} }
export class CloserEventSlaPoliciesSaveDto { constructor(readonly organizationId: string, readonly userId: string, readonly input: CloserEventSlaPoliciesInputDto, readonly correlationId: string | null) {} }
export class CloserSlaNotificationsListDto { constructor(readonly organizationId: string, readonly userId: string, readonly canManageAll: boolean, readonly limit: number) {} }
export class CloserSlaNotificationDto { constructor(readonly id: string, readonly closerEventId: string, readonly conversationId: string, readonly notificationType: string, readonly eventType: string, readonly summary: string, readonly accountName: string | null, readonly dueAt: string, readonly createdAt: string) {} }
export class CloserSlaNotificationReadDto { constructor(readonly id: string, readonly organizationId: string, readonly userId: string) {} }
export class CloserEventsPageDto { constructor(readonly data: CloserEventDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {} }
export type CloserQueueContentValuesDto = Readonly<Record<string, string | number>>;
export class CloserQueueItemDto {
  constructor(
    readonly id: string,
    readonly kind: (typeof closerQueueWorkKindValues)[number],
    readonly accountName: string,
    readonly contactName: string,
    readonly ownerName: string | null,
    readonly titleText: string | null,
    readonly titleKey: string | null,
    readonly contextText: string | null,
    readonly contextKey: string | null,
    readonly contextPrefix: string | null,
    readonly contextDate: string | null,
    readonly waitingSince: string | null,
    readonly conversationStatus: string | null,
    readonly occurredAt: string,
    readonly deadline: string | null,
    readonly handoff?: import('../handoffs/handoffs.dto').HandoffRecordDto,
    readonly event?: CloserEventDto,
    readonly task?: { readonly id: string },
    readonly conversation?: { readonly id: string; readonly status: string; readonly lastMessageAt: string | null; readonly createdAt: string },
  ) {}
}
export class CloserQueueSummaryDto { constructor(readonly actionItems: number, readonly unreadConversations: number, readonly handoffs: number, readonly waitingFirstActivity: number, readonly replies: number, readonly overdue: number, readonly noAction: number, readonly openTasks: number) {} }
export class CloserQueuePageDto {
  constructor(readonly data: CloserQueueItemDto[], readonly summary: CloserQueueSummaryDto, readonly partial: boolean, readonly summaryUnavailable: boolean, readonly queueUnavailable: boolean, readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {}
}
export class CloserEventMutationDto { constructor(readonly organizationId: string, readonly eventId: string, readonly actorUserId: string, readonly canManageAll: boolean, readonly input: CloserEventActionInputDto, readonly correlationId: string | null) {} }
export class CloserEventStateDto { constructor(readonly id: string, readonly status: string, readonly assignedToUserId: string, readonly acknowledgedAt: string | null, readonly snoozedUntil: string | null, readonly resolvedAt: string | null) {} }
export class CloserEventAssigneeDto { constructor(readonly id: string, readonly name: string) {} }
