import { z } from 'zod';
import type { MessageAttachmentDto } from '../attachments/attachments.dto';
import { conversationStatus, messageActorType, messageDeliveryState, messageDirection } from '../db/schema';
import type { MessageProviderMetadata } from '../db/schema';
import type { OUTBOUND_MEDIA_TYPE } from './outbound-media.constants';
import { phoneNumberSchema } from '../common/phone-number';
import { INBOX_REPLY_SNIPPET_CATEGORY_VALUES } from './inbox.constants';

export const listConversationsSchema = z.object({ conversationId: z.string().uuid().optional(), businessLineId: z.string().uuid().optional(), status: z.enum(conversationStatus.enumValues).optional(), channelId: z.string().uuid().optional(), tagId: z.string().uuid().optional(), ownerUserId: z.union([z.string().uuid(), z.literal('unassigned')]).optional(), mineOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'), search: z.string().trim().max(120).optional(), unreadOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'), awaitingHumanReplyOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'), archivedOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true'), sort: z.enum(['priority', 'newest', 'oldest']).default('priority'), limit: z.coerce.number().int().min(1).max(100).default(25), offset: z.coerce.number().int().min(0).default(0) }).strict();
export const setConversationArchivedSchema = z.object({ archived: z.boolean() }).strict();
export type SetConversationArchivedInputDto = z.infer<typeof setConversationArchivedSchema>;
export const setConversationPinnedSchema = z.object({ pinned: z.boolean() }).strict();
export type SetConversationPinnedInputDto = z.infer<typeof setConversationPinnedSchema>;
export const setConversationMutedSchema = z.object({ muted: z.boolean() }).strict();
export type SetConversationMutedInputDto = z.infer<typeof setConversationMutedSchema>;
export type ListConversationsQueryDto = z.infer<typeof listConversationsSchema>;
export const startLeadConversationSchema = z.object({ leadId: z.string().uuid(), leadContactId: z.string().uuid().optional(), channelId: z.string().uuid() }).strict();
export type StartLeadConversationInputDto = z.infer<typeof startLeadConversationSchema>;
export const sendLeadFirstMessageSchema = z.object({ leadId: z.string().uuid(), leadContactId: z.string().uuid(), channelId: z.string().uuid(), bodyText: z.string().trim().min(1).max(4096), idempotencyKey: z.string().uuid() }).strict();
export type SendLeadFirstMessageInputDto = z.infer<typeof sendLeadFirstMessageSchema>;
export const listInboxReplySnippetsSchema = z.object({ businessLineId: z.string().uuid() }).strict();
export type ListInboxReplySnippetsQueryDto = z.infer<typeof listInboxReplySnippetsSchema>;
export const createInboxReplySnippetSchema = z.object({ businessLineId: z.string().uuid(), title: z.string().trim().min(2).max(80), category: z.enum(INBOX_REPLY_SNIPPET_CATEGORY_VALUES), bodyText: z.string().trim().min(1).max(4096) }).strict();
export type CreateInboxReplySnippetInputDto = z.infer<typeof createInboxReplySnippetSchema>;
export const updateInboxReplySnippetSchema = z.object({ title: z.string().trim().min(2).max(80), category: z.enum(INBOX_REPLY_SNIPPET_CATEGORY_VALUES), bodyText: z.string().trim().min(1).max(4096) }).strict();
export type UpdateInboxReplySnippetInputDto = z.infer<typeof updateInboxReplySnippetSchema>;
export class InboxReplySnippetDto { constructor(readonly id: string, readonly businessLineId: string, readonly title: string, readonly category: (typeof INBOX_REPLY_SNIPPET_CATEGORY_VALUES)[number], readonly bodyText: string, readonly updatedAt: string) {} }
export class InboxReplySnippetsResultDto { constructor(readonly businessLineId: string, readonly canManage: boolean, readonly data: InboxReplySnippetDto[]) {} }
export class InboxReplySnippetDeletedDto { constructor(readonly deleted: boolean) {} }
export class InboxReplySnippetCreateCommandDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly correlationId: string | null, readonly input: CreateInboxReplySnippetInputDto) {} }
export class InboxReplySnippetUpdateCommandDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly correlationId: string | null, readonly snippetId: string, readonly input: UpdateInboxReplySnippetInputDto) {} }
export class InboxReplySnippetDeleteCommandDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly correlationId: string | null, readonly snippetId: string) {} }
export class StartLeadConversationRepositoryDto { constructor(readonly organizationId: string, readonly actorUserId: string, readonly input: StartLeadConversationInputDto, readonly canManageAll: boolean, readonly isPlatformOrganizationContext: boolean) {} }
export class StartedLeadConversationDto { constructor(readonly conversationId: string, readonly existing: boolean) {} }
export const conversationAutomationModeSchema = z.enum(['assistant', 'human', 'paused']);
export type ConversationAutomationMode = z.infer<typeof conversationAutomationModeSchema>;
export const setConversationAutomationModeSchema = z.object({ mode: conversationAutomationModeSchema }).strict();
export type SetConversationAutomationModeInputDto = z.infer<typeof setConversationAutomationModeSchema>;
export const conversationStatusUpdateSchema = z.object({ status: z.enum(['open', 'resolved']) }).strict();
export type ConversationStatusUpdateInputDto = z.infer<typeof conversationStatusUpdateSchema>;
export const assignConversationSchema = z.object({ ownerUserId: z.string().uuid() }).strict();
export type AssignConversationDto = z.infer<typeof assignConversationSchema>;
export const reconcileConversationContactSchema = z.object({ leadId: z.string().uuid(), name: z.string().trim().min(2).max(160).optional(), phone: phoneNumberSchema.optional(), isPrimary: z.boolean().default(false), isInterested: z.boolean().default(false) }).strict();
export type ReconcileConversationContactInputDto = z.infer<typeof reconcileConversationContactSchema>;
export const updateConversationContactDetailsSchema = z.object({ name: z.string().trim().min(2).max(160), email: z.union([z.email().max(254), z.literal('')]) }).strict();
export type UpdateConversationContactDetailsInputDto = z.infer<typeof updateConversationContactDetailsSchema>;
export const createConversationOpportunitySchema = z.object({ requestKey: z.string().uuid(), leadId: z.string().uuid().optional(), companyName: z.string().trim().min(2).max(160).optional(), createOpportunity: z.boolean().default(true), pipelineStageKey: z.string().min(1).max(200).optional(), summary: z.string().trim().max(8000).default(''), confirmedFacts: z.array(z.string().trim().min(1).max(500)).max(40).default([]), unknowns: z.array(z.string().trim().min(1).max(500)).max(40).default([]), nextAction: z.string().trim().min(3).max(240), nextActionAt: z.string().datetime({ offset: true }) }).strict().superRefine((input, context) => {
  if (input.createOpportunity && !input.summary.trim()) context.addIssue({ code: 'custom', path: ['summary'], message: 'A summary is required to create an opportunity.' });
  if (new Date(input.nextActionAt).getTime() <= Date.now()) context.addIssue({ code: 'custom', path: ['nextActionAt'], message: 'Choose a future date and time for the follow-up task.' });
});
export type CreateConversationOpportunityInputDto = z.infer<typeof createConversationOpportunitySchema>;
export const createConversationFollowUpSchema = z.object({ requestKey: z.string().uuid(), title: z.string().trim().min(2).max(240), dueAt: z.string().datetime({ offset: true }), assignedToUserId: z.string().uuid().optional(), conversationSummary: z.string().trim().max(8000).optional() }).strict().superRefine((input, context) => {
  if (new Date(input.dueAt).getTime() <= Date.now()) context.addIssue({ code: 'custom', path: ['dueAt'], message: 'Choose a future date and time for the follow-up task.' });
});
export type CreateConversationFollowUpInputDto = z.infer<typeof createConversationFollowUpSchema>;
export const conversationTypingPresenceSchema = z.object({ state: z.enum(['composing', 'paused']) }).strict();
export type ConversationTypingPresenceInputDto = z.infer<typeof conversationTypingPresenceSchema>;
export class ConversationOpportunityCreateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly input: CreateConversationOpportunityInputDto, readonly canManageAll: boolean, readonly isPlatformOrganizationContext: boolean, readonly correlationId: string | null) {} }
export class ConversationFollowUpCreateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly input: CreateConversationFollowUpInputDto, readonly correlationId: string | null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationContactReconcileDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly leadId: string, readonly name: string | undefined, readonly phone: string | undefined, readonly isPrimary: boolean, readonly isInterested: boolean, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationContactDetailsUpdateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly name: string, readonly email: string | null, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationContactReconcileResultDto { constructor(readonly conversationId: string, readonly leadId: string, readonly accountName: string, readonly contactName: string, readonly phone: string | null) {} }
export const markConversationReadSchema = z.object({ lastInboundMessageId: z.string().uuid().nullable() }).strict();
export type MarkConversationReadInputDto = z.infer<typeof markConversationReadSchema>;
export class ConversationRepositoryListDto { constructor(readonly organizationId: string, readonly userId: string, readonly canManageAll: boolean, readonly query: ListConversationsQueryDto) {} }
export const createConversationTagSchema = z.object({ name: z.string().trim().min(2).max(32), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#dbeafe') }).strict();
export type CreateConversationTagDto = z.infer<typeof createConversationTagSchema>;
export class ConversationTagMutationDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly name: string, readonly color: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationTagRemoveDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly tagId: string, readonly actorUserId: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationTagDto { constructor(readonly id: string, readonly name: string, readonly color = '#dbeafe', readonly origin: 'local' | 'whatsapp' | 'both' = 'local', readonly providerSyncState: 'local' | 'provider_accepted' | 'provider_confirmed' | 'failed' = 'local') {} }
export class AssistantQualificationDto { constructor(readonly intent: string, readonly summary: string, readonly confirmedFacts: string[], readonly unknowns: string[], readonly nextStep: string, readonly updatedAt: string) {} }
export class ConversationLeadSummaryDto { constructor(readonly status: string, readonly source: string, readonly nextActionAt: string | null) {} }
export class ConversationListItemDto {
  constructor(readonly id: string, readonly provider: string, readonly status: (typeof conversationStatus.enumValues)[number], readonly accountName: string | null, readonly personName: string | null, readonly personEmail: string | null, readonly personPhone: string | null, readonly lead: ConversationLeadSummaryDto | null, readonly lastMessageAt: string | null, readonly createdAt: string, readonly channelId: string | null, readonly channelName: string | null, readonly channelPhoneNumber: string | null, readonly channelProvider: string | null, readonly ownerUserId: string | null, readonly ownerName: string | null, readonly automationMode: ConversationAutomationMode, readonly replyAvailable: boolean, readonly unread: boolean, readonly tags: ConversationTagDto[] = [], readonly assistantQualification: AssistantQualificationDto | null = null, readonly businessLineId: string | null = null, readonly businessLineName: string | null = null, readonly providerArchived: boolean | null = null, readonly providerPinned: boolean | null = null, readonly providerUnreadCount: number | null = null, readonly providerDeleted: boolean | null = null, readonly conversationType: 'direct' | 'group' = 'direct', readonly displayName: string | null = null, readonly lastMessagePreview: string | null = null, readonly lastMessageDirection: 'inbound' | 'outbound' | 'internal' | null = null, readonly lastMessageDeliveryState: (typeof messageDeliveryState.enumValues)[number] | null = null, readonly firstUnreadMessageId: string | null = null, readonly lastMessagePreviewKind: 'text' | 'encrypted_reaction' | 'non_text' | null = null, readonly lastMessageAuthorName: string | null = null, readonly lastMessageAuthorPhone: string | null = null, readonly awaitingHumanReplySince: string | null = null, readonly replyAssessmentPending = false, readonly replyAssessmentDelayed = false, readonly replyAssessmentUncertain = false, readonly replyAssessmentCanRestore = false, readonly whatsappBlocked = false, readonly isMuted = false) {}
}
export class ConversationPageDto { constructor(readonly data: ConversationListItemDto[], readonly pagination: { readonly limit: number; readonly offset: number; readonly total: number; readonly hasNextPage: boolean }) {} }
export class ConversationControlDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationAutomationUpdateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly mode: ConversationAutomationMode, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationStatusUpdateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly status: 'open' | 'resolved', readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationReplyAssessmentRestoreDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationControlResultDto { constructor(readonly id: string, readonly ownerUserId: string | null, readonly automationMode: ConversationAutomationMode) {} }
export class ConversationAssignDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly ownerUserId: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationAssigneeDto { constructor(readonly id: string, readonly name: string, readonly role: string) {} }
export const sendConversationMessageSchema = z.object({ bodyText: z.string().trim().min(1).max(4096), idempotencyKey: z.string().uuid(), targetMessageId: z.string().uuid().optional(), mode: z.enum(['reply', 'reaction']).default('reply') }).strict();
export const editConversationMessageSchema = z.object({ bodyText: z.string().trim().min(1).max(4096) }).strict();
export type EditConversationMessageDto = z.infer<typeof editConversationMessageSchema>;
export const setWhatsappContactBlockSchema = z.object({ blocked: z.boolean() }).strict();
export const hideConversationMessageSchema = z.object({}).strict();
export type SendConversationMessageDto = z.infer<typeof sendConversationMessageSchema>;
export const sendConversationMediaSchema = z.object({ bodyText: z.string().trim().max(4096).optional(), idempotencyKey: z.string().uuid() }).strict();
export type SendConversationMediaDto = z.infer<typeof sendConversationMediaSchema>;
export const sendConversationContactSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  phoneNumber: phoneNumberSchema,
  organization: z.string().trim().max(160).optional(),
  email: z.email().max(254).optional(),
  url: z.url().max(2048).refine((value) => ['http:', 'https:'].includes(new URL(value).protocol)).optional(),
  idempotencyKey: z.string().uuid(),
}).strict();
export type SendConversationContactDto = z.infer<typeof sendConversationContactSchema>;
export const sendConversationLocationSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: z.string().trim().max(160).optional(),
  address: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().uuid(),
}).strict();
export type SendConversationLocationDto = z.infer<typeof sendConversationLocationSchema>;
export const sendConversationPollSchema = z.object({
  title: z.string().trim().min(1).max(255),
  options: z.array(z.string().trim().min(1).max(100)).min(2).max(12),
  selectableCount: z.number().int().min(1).max(12).default(1),
  idempotencyKey: z.string().uuid(),
}).strict();
export type SendConversationPollDto = z.infer<typeof sendConversationPollSchema>;
export const sendConversationInteractiveSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('buttons'),
    bodyText: z.string().trim().min(1).max(1024),
    footer: z.string().trim().max(60).optional(),
    buttons: z.array(z.string().trim().min(1).max(20)).min(1).max(3),
    idempotencyKey: z.string().uuid(),
  }).strict(),
  z.object({
    kind: z.literal('list'),
    bodyText: z.string().trim().min(1).max(1024),
    buttonText: z.string().trim().min(1).max(20),
    footer: z.string().trim().max(60).optional(),
    sections: z.array(z.object({
      title: z.string().trim().max(24).optional(),
      rows: z.array(z.object({
        title: z.string().trim().min(1).max(24),
        description: z.string().trim().max(72).optional(),
      })).min(1).max(10),
    })).min(1).max(10),
    idempotencyKey: z.string().uuid(),
  }).strict(),
]);
export type SendConversationInteractiveDto = z.infer<typeof sendConversationInteractiveSchema>;
export type OutboundMediaInputDto = { readonly id: string; readonly mediaType: typeof OUTBOUND_MEDIA_TYPE[keyof typeof OUTBOUND_MEDIA_TYPE]; readonly mimeType: string; readonly fileName: string; readonly sizeBytes: number; readonly sha256: string };
export const createConversationNoteSchema = z.object({ bodyText: z.string().trim().min(1).max(4096), idempotencyKey: z.string().uuid() }).strict();
export type CreateConversationNoteDto = z.infer<typeof createConversationNoteSchema>;
export class ConversationNoteCreateDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly bodyText: string, readonly idempotencyKey: string, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationMessageSendDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly actorUserId: string, readonly bodyText: string | null, readonly idempotencyKey: string, readonly correlationId: string | null = null, readonly attachment: OutboundMediaInputDto | null = null, readonly isPlatformOrganizationContext = false, readonly targetMessageId: string | null = null, readonly mode: 'reply' | 'reaction' = 'reply', readonly allowLeadQueueSend = false, readonly leadId: string | null = null, readonly leadContactId: string | null = null) {} }
export class ConversationMessageDeliveryDto { constructor(readonly organizationId: string, readonly messageId: string, readonly actorUserId: string, readonly deliveryState: 'accepted' | 'failed' | 'unknown', readonly externalMessageId: string | null, readonly correlationId: string | null = null, readonly firstOutreachLeadId: string | null = null) {} }
export class MessageRecordDto {
  constructor(readonly id: string, readonly direction: (typeof messageDirection.enumValues)[number], readonly actorType: (typeof messageActorType.enumValues)[number], readonly bodyText: string | null, readonly deliveryState: (typeof messageDeliveryState.enumValues)[number], readonly occurredAt: string, readonly actorUserId: string | null = null, readonly actorName: string | null = null, readonly attachments: MessageAttachmentDto[] = [], readonly transcriptText: string | null = null, readonly isDeleted = false, readonly providerMetadata: MessageProviderMetadata | null = null, readonly externalMessageId: string | null = null, readonly isHiddenForUser = false, readonly transcriptionStatus: 'processing' | 'failed' | null = null) {}
}
export class ConversationGroupParticipantsResultDto {
  constructor(readonly supported: boolean, readonly participants: Array<{ readonly id: string; readonly phone: string | null; readonly name: string | null; readonly isAdmin: boolean }>, readonly stale = false) {}
}
export class ConversationMessagesQueryDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly userId: string, readonly limit: number, readonly offset: number, readonly search = '', readonly isPlatformOrganizationContext = false) {} }
export class ConversationReadDto { constructor(readonly organizationId: string, readonly conversationId: string, readonly userId: string, readonly lastInboundMessageId: string | null, readonly correlationId: string | null = null, readonly isPlatformOrganizationContext = false) {} }
export class ConversationReadResultDto { constructor(readonly conversationId: string, readonly lastReadAt: string | null, readonly advanced = false, readonly cursorExternalMessageId: string | null = null) {} }
export class LinkPreviewDto { constructor(readonly url: string, readonly title: string | null, readonly description: string | null, readonly image: string | null) {} }
