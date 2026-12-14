import type { ApiRequestDto } from '../common/api-request.dto';
import type { ConversationPageDto, ListConversationsQueryDto } from '../inbox/inbox.dto';
import type { ListTasksQueryDto, TaskRecordDto } from '../leads/leads.dto';

export interface IInboxReadService {
  list(request: ApiRequestDto, query: ListConversationsQueryDto): Promise<ConversationPageDto>;
}

export interface ILeadsReadService {
  listTasks(request: ApiRequestDto, query: ListTasksQueryDto): Promise<TaskRecordDto[]>;
}

export const INBOX_READ_SERVICE = Symbol('INBOX_READ_SERVICE');
export const LEADS_READ_SERVICE = Symbol('LEADS_READ_SERVICE');
