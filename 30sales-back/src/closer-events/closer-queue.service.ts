import { Injectable, Inject } from '@nestjs/common';
import { ApiRequestDto } from '../common/api-request.dto';
import { listConversationsSchema, type ConversationListItemDto } from '../inbox/inbox.dto';
import { HandoffsService } from '../handoffs/handoffs.service';
import { listHandoffsSchema, type HandoffRecordDto, type HandoffStatus } from '../handoffs/handoffs.dto';
import { listTasksSchema, type TaskRecordDto } from '../leads/leads.dto';
import { type IInboxReadService, type ILeadsReadService, INBOX_READ_SERVICE, LEADS_READ_SERVICE } from './closer-queue.contracts';
import { OpportunitiesService } from '../opportunities/opportunities.service';
import { listOpportunitiesSchema, type OpportunityRecordDto } from '../opportunities/opportunities.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import {
  type CloserEventDto,
  CloserQueueItemDto,
  CloserQueuePageDto,
  CloserQueueSummaryDto,
  type ListCloserQueueQueryDto,
  listCloserEventsSchema,
} from './closer-events.dto';
import { CloserEventsService } from './closer-events.service';

const QUEUE_PAGE_SIZE = 100;
const QUEUE_PAGE_BATCH_SIZE = 4;
const MAX_OPPORTUNITY_PAGES = 20;
const MAX_QUEUE_PAGES = 10;
const ACTIVE_CONVERSATION_STATUSES = ['open', 'pending', 'snoozed'] as const;
const TERMINAL_OPPORTUNITY_STAGES = ['won', 'lost'] as const;
const HANDOFF_EVENT_TYPES = ['qualified_handoff', 'human_requested'] as const;
const PRIORITY: Record<CloserQueueItemDto['kind'], number> = {
  handoff: 0,
  awaiting_first_activity: 0,
  lead_reply: 0,
  unread_conversation: 0,
  overdue: 1,
  task: 2,
  no_action: 3,
};

type QueuePage<T> = { readonly data: T[]; readonly pagination: { readonly total: number; readonly hasNextPage: boolean } };
type QueueSource<T> = { readonly data: T[]; readonly failed: boolean };

async function collectPages<T>(fetchPage: (offset: number) => Promise<QueuePage<T>>, maxPages = Number.POSITIVE_INFINITY): Promise<T[]> {
  const records: T[] = [];
  let offset = 0;
  let pagesLoaded = 0;
  while (pagesLoaded < maxPages) {
    const firstPage = await fetchPage(offset);
    records.push(...firstPage.data);
    pagesLoaded += 1;
    if (!firstPage.pagination.hasNextPage) return records;
    const remainingPages = Math.ceil((firstPage.pagination.total - offset - firstPage.data.length) / QUEUE_PAGE_SIZE);
    const batchCount = Math.min(QUEUE_PAGE_BATCH_SIZE - 1, remainingPages, maxPages - pagesLoaded);
    if (batchCount === 0) return records;
    const batch = await Promise.all(Array.from({ length: batchCount }, (_, index) => fetchPage(offset + QUEUE_PAGE_SIZE * (index + 1))));
    records.push(...batch.flatMap((page) => page.data));
    pagesLoaded += batch.length;
    if (batch.some((page) => !page.pagination.hasNextPage)) return records;
    offset += QUEUE_PAGE_SIZE * (batch.length + 1);
  }
  return records;
}

async function collectRecords<T>(fetchPage: (offset: number) => Promise<T[]>, maxPages: number): Promise<T[]> {
  const records: T[] = [];
  let offset = 0;
  let pagesLoaded = 0;
  while (pagesLoaded < maxPages) {
    const firstPage = await fetchPage(offset);
    records.push(...firstPage);
    pagesLoaded += 1;
    if (firstPage.length < QUEUE_PAGE_SIZE) return records;
    const batchCount = Math.min(QUEUE_PAGE_BATCH_SIZE - 1, maxPages - pagesLoaded);
    const batch = await Promise.all(Array.from({ length: batchCount }, (_, index) => fetchPage(offset + QUEUE_PAGE_SIZE * (index + 1))));
    records.push(...batch.flat());
    pagesLoaded += batch.length;
    if (batch.some((page) => page.length < QUEUE_PAGE_SIZE)) return records;
    offset += QUEUE_PAGE_SIZE * (batch.length + 1);
  }
  return records;
}

function pageSource<T>(result: PromiseSettledResult<T[]>): QueueSource<T> {
  return result.status === 'fulfilled' ? { data: result.value, failed: false } : { data: [], failed: true };
}

@Injectable()
export class CloserQueueService {
  constructor(
    private readonly tenantAccess: TenantAccessService,
    private readonly handoffs: HandoffsService,
    private readonly opportunities: OpportunitiesService,
    private readonly closerEvents: CloserEventsService,
    @Inject(LEADS_READ_SERVICE) private readonly leads: ILeadsReadService,
    @Inject(INBOX_READ_SERVICE) private readonly inbox: IInboxReadService,
  ) {}

  async list(request: ApiRequestDto, query: ListCloserQueueQueryDto): Promise<CloserQueuePageDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const [handoffResult, opportunityResult, eventResult, taskResult, conversationResult] = await Promise.allSettled([
      this.listHandoffs(request, query.businessLineId),
      this.listOpportunities(request, query.businessLineId),
      this.listEvents(request, query.businessLineId),
      this.listTasks(request, query.businessLineId),
      this.listUnreadConversations(request, query.businessLineId),
    ]);
    const handoffs = pageSource(handoffResult);
    const opportunities = pageSource(opportunityResult);
    const events = pageSource(eventResult);
    const tasks = pageSource(taskResult);
    const conversations = pageSource(conversationResult);
    const sources = [handoffs, opportunities, events, tasks, conversations];
    const failedSources = sources.filter((source) => source.failed).length;
    const handoffByOpportunity = new Map(handoffs.data.map((handoff) => [handoff.opportunityId, handoff]));
    const ownedOpportunityIds = new Set(opportunities.data.filter((opportunity) => opportunity.ownerUserId === context.userId && !TERMINAL_OPPORTUNITY_STAGES.some((stage) => stage === opportunity.stage)).map((opportunity) => opportunity.id));
    const waitingFirstActivity = handoffs.data.filter((handoff) => handoff.status === 'accepted' && ownedOpportunityIds.has(handoff.opportunityId) && !handoff.firstActivityAt && handoff.acceptedAt);
    const waitingOpportunityIds = new Set(waitingFirstActivity.map((handoff) => handoff.opportunityId));
    const linkedHandoffIds = new Set(events.data.flatMap((event) => {
      const handoff = HANDOFF_EVENT_TYPES.some((eventType) => eventType === event.eventType) ? handoffByOpportunity.get(event.opportunityId) : undefined;
      return handoff ? [handoff.id] : [];
    }));
    const allItems: CloserQueueItemDto[] = [];

    for (const handoff of handoffs.data.filter((item) => item.status === 'requested' && !linkedHandoffIds.has(item.id))) {
      allItems.push(new CloserQueueItemDto(`handoff:${handoff.id}`, 'handoff', handoff.accountName, handoff.contactName ?? '', handoff.closerName, handoff.reason, null, handoff.evidence, null, null, null, null, null, handoff.requestedAt, handoff.nextStepAt, handoff));
    }
    for (const event of events.data) {
      const handoff = HANDOFF_EVENT_TYPES.some((eventType) => eventType === event.eventType) ? handoffByOpportunity.get(event.opportunityId) : undefined;
      allItems.push(new CloserQueueItemDto(
        handoff ? `handoff:${handoff.id}` : `event:${event.id}`,
        handoff ? 'handoff' : 'lead_reply',
        event.accountName ?? event.summary,
        event.contactName ?? '',
        handoff?.closerName ?? null,
        handoff?.reason ?? null,
        handoff ? null : `closerEventTypes.${event.eventType}`,
        handoff?.evidence ?? event.evidence ?? '',
        null,
        null,
        null,
        null,
        null,
        event.occurredAt,
        event.dueAt ?? handoff?.nextStepAt ?? null,
        handoff,
        event,
      ));
    }
    for (const handoff of waitingFirstActivity) {
      if (!handoff.acceptedAt) continue;
      allItems.push(new CloserQueueItemDto(`accepted-handoff:${handoff.id}`, 'awaiting_first_activity', handoff.accountName, handoff.contactName ?? '', handoff.closerName, null, 'closerQueue.awaitingFirstActivity', null, 'closerQueue.waitingElapsed', handoff.evidence, null, handoff.acceptedAt, null, handoff.acceptedAt, null, handoff));
    }
    const now = Date.now();
    for (const opportunity of opportunities.data) {
      if (TERMINAL_OPPORTUNITY_STAGES.some((stage) => stage === opportunity.stage) || opportunity.ownerUserId !== context.userId || waitingOpportunityIds.has(opportunity.id)) continue;
      const deadlineAt = opportunity.nextActionAt ? new Date(opportunity.nextActionAt).getTime() : null;
      if (deadlineAt !== null && deadlineAt > now) continue;
      const kind = deadlineAt === null ? 'no_action' : 'overdue';
      const titleText = opportunity.nextAction;
      const titleKey = titleText ? null : opportunity.stage === 'custom' ? (opportunity.pipelineStageName ? null : 'pipelineStageSettings.custom') : `opportunityStages.${opportunity.stage}`;
      allItems.push(new CloserQueueItemDto(`opportunity:${opportunity.id}`, kind, opportunity.accountName, opportunity.contactName ?? '', opportunity.ownerName, titleText ?? opportunity.pipelineStageName ?? null, titleKey, opportunity.name, kind === 'overdue' ? 'closerQueue.overdueContext' : 'closerQueue.noActionContext', null, opportunity.nextActionAt, null, null, opportunity.updatedAt, opportunity.nextActionAt));
    }
    for (const task of tasks.data) {
      const isOverdue = new Date(task.dueAt).getTime() < now;
      allItems.push(new CloserQueueItemDto(`task:${task.id}`, isOverdue ? 'overdue' : 'task', task.accountName, task.contactName ?? '', null, task.title, null, null, isOverdue ? 'closerQueue.taskOverdueContext' : 'closerQueue.taskDueContext', null, null, null, null, task.dueAt, task.dueAt, undefined, undefined, { id: task.id }));
    }
    for (const conversation of conversations.data.filter((item) => item.unread && ACTIVE_CONVERSATION_STATUSES.some((status) => status === item.status))) {
      allItems.push(new CloserQueueItemDto(`conversation:${conversation.id}`, 'unread_conversation', conversation.accountName ?? conversation.channelName ?? conversation.provider, conversation.personName ?? '', conversation.ownerName, null, 'closerQueue.unreadConversationTitle', null, 'closerQueue.unreadConversationContext', null, null, null, conversation.status, conversation.lastMessageAt ?? conversation.createdAt, null, undefined, undefined, undefined, { id: conversation.id, status: conversation.status, lastMessageAt: conversation.lastMessageAt, createdAt: conversation.createdAt }));
    }

    const summary = new CloserQueueSummaryDto(
      allItems.filter((item) => item.kind !== 'unread_conversation').length,
      allItems.filter((item) => item.kind === 'unread_conversation').length,
      allItems.filter((item) => item.kind === 'handoff').length,
      allItems.filter((item) => item.kind === 'awaiting_first_activity').length,
      allItems.filter((item) => item.event !== undefined).length,
      allItems.filter((item) => item.kind === 'overdue').length,
      allItems.filter((item) => item.kind === 'no_action').length,
      allItems.filter((item) => item.task !== undefined).length,
    );
    const filtered = allItems.filter((item) => this.matchesFilter(item, query)).sort((left, right) => this.compare(left, right, query.sortBy, query.sortDirection));
    const data = filtered.slice(query.offset, query.offset + query.limit);
    return new CloserQueuePageDto(data, summary, failedSources > 0, failedSources > 0, failedSources === sources.length, { limit: query.limit, offset: query.offset, total: filtered.length, hasNextPage: query.offset + data.length < filtered.length });
  }

  private async listHandoffs(request: ApiRequestDto, businessLineId?: string): Promise<HandoffRecordDto[]> {
    const results = await Promise.all((['requested', 'accepted'] as const).map((status: HandoffStatus) => collectRecords((offset) => this.handoffs.list(request, listHandoffsSchema.parse({ status, businessLineId, limit: QUEUE_PAGE_SIZE, offset })), MAX_QUEUE_PAGES)));
    return results.flat();
  }

  private async listOpportunities(request: ApiRequestDto, businessLineId?: string): Promise<OpportunityRecordDto[]> {
    return collectRecords((offset) => this.opportunities.list(request, listOpportunitiesSchema.parse({ businessLineId, view: 'mine', limit: QUEUE_PAGE_SIZE, offset })), MAX_OPPORTUNITY_PAGES);
  }

  private async listEvents(request: ApiRequestDto, businessLineId?: string): Promise<CloserEventDto[]> {
    return collectPages((offset) => this.closerEvents.list(request, listCloserEventsSchema.parse({ businessLineId, limit: QUEUE_PAGE_SIZE, offset })), MAX_QUEUE_PAGES);
  }

  private async listTasks(request: ApiRequestDto, businessLineId?: string): Promise<TaskRecordDto[]> {
    return collectRecords((offset) => this.leads.listTasks(request, listTasksSchema.parse({ businessLineId, status: 'open', sortBy: 'dueAt', sortDirection: 'asc', limit: QUEUE_PAGE_SIZE, offset })), MAX_QUEUE_PAGES);
  }

  private async listUnreadConversations(request: ApiRequestDto, businessLineId?: string): Promise<ConversationListItemDto[]> {
    return collectPages((offset) => this.inbox.list(request, listConversationsSchema.parse({ businessLineId, unreadOnly: 'true', limit: QUEUE_PAGE_SIZE, offset })), MAX_QUEUE_PAGES);
  }

  private matchesFilter(item: CloserQueueItemDto, query: ListCloserQueueQueryDto): boolean {
    const matchesKind = !query.kind
      ? item.kind !== 'unread_conversation'
      : query.kind === 'conversation_events' ? item.event !== undefined
        : query.kind === 'open_tasks' ? item.task !== undefined
          : query.kind === 'unread_conversations' ? item.conversation !== undefined
            : item.kind === query.kind;
    if (!matchesKind) return false;
    const needle = query.search.trim().toLocaleLowerCase();
    if (!needle) return true;
    const searchable = [item.accountName, item.contactName, item.titleText, item.titleKey, item.contextText, item.contextKey, item.contextPrefix, item.handoff?.evidence, item.event?.summary, item.event?.evidence].filter((value): value is string => Boolean(value)).join(' ').toLocaleLowerCase();
    return searchable.includes(needle);
  }

  private compare(left: CloserQueueItemDto, right: CloserQueueItemDto, sortBy: ListCloserQueueQueryDto['sortBy'], sortDirection: ListCloserQueueQueryDto['sortDirection']): number {
    const direction = sortDirection === 'asc' ? 1 : -1;
    let comparison = 0;
    if (sortBy === 'priority') comparison = (left.event?.priority === 'urgent' ? -1 : PRIORITY[left.kind]) - (right.event?.priority === 'urgent' ? -1 : PRIORITY[right.kind]);
    if (sortBy === 'account') comparison = left.accountName.localeCompare(right.accountName);
    if (sortBy === 'event') comparison = (left.titleText ?? left.titleKey ?? '').localeCompare(right.titleText ?? right.titleKey ?? '');
    if (sortBy === 'deadline') comparison = (left.deadline ? new Date(left.deadline).getTime() : Number.POSITIVE_INFINITY) - (right.deadline ? new Date(right.deadline).getTime() : Number.POSITIVE_INFINITY);
    return comparison * direction || (sortBy === 'priority' ? new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime() : 0) || left.id.localeCompare(right.id);
  }
}
