import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { ApiRequestDto } from '../common/api-request.dto';
import { safeErrorDiagnostics } from '../common/safe-error-diagnostics';
import { retryWithBackoff } from '../common/retry-with-backoff';
import { LinkPreviewService } from '../common/link-preview.service';
import { TenantAccessService } from '../common/tenant-access.service';
import { AssignConversationDto, ConversationAssignDto, ConversationAutomationMode, ConversationAutomationUpdateDto, ConversationContactReconcileDto, ConversationContactDetailsUpdateDto, ConversationControlDto, ConversationMessageDeliveryDto, ConversationMessageSendDto, ConversationMessagesQueryDto, ConversationNoteCreateDto, ConversationPageDto, ConversationReadDto, ConversationRepositoryListDto, ConversationReplyAssessmentRestoreDto, ConversationStatusUpdateDto, ConversationTagMutationDto, ConversationTagRemoveDto, ConversationOpportunityCreateDto, ConversationFollowUpCreateDto, CreateConversationNoteDto, CreateConversationTagDto, LinkPreviewDto, ListConversationsQueryDto, MarkConversationReadInputDto, MessageRecordDto, SendConversationMessageDto, SendConversationMediaDto, SendConversationContactDto, SendConversationLocationDto, SendConversationPollDto, SendConversationInteractiveDto, type ConversationStatusUpdateInputDto, type ReconcileConversationContactInputDto, type CreateConversationOpportunityInputDto, type CreateConversationFollowUpInputDto, type ConversationTypingPresenceInputDto, type UpdateConversationContactDetailsInputDto, type StartLeadConversationInputDto, type SendLeadFirstMessageInputDto, StartLeadConversationRepositoryDto, StartedLeadConversationDto } from './inbox.dto';
import { CHANNEL_PROVIDER } from '../channels/channels.constants';
import { InboxRepository } from './inbox.repository';
import { InboxTagRepository } from './inbox-tag.repository';
import { InboxReplySnippetRepository } from './inbox-reply-snippet.repository';
import { InboxMessageRepository } from './inbox-message.repository';
import { ChannelCredentialResolverService } from '../channels/channel-credential-resolver.service';
import { ChannelMessagingAdapterRegistry } from './channel-messaging-adapter.registry';
import { MEDIA_STORAGE, type MediaStorage } from '../attachments/media-storage';
import { prepareOutboundMedia, prepareOutboundSticker, type IncomingMediaFile, type PreparedOutboundMedia } from './outbound-media';
import { OUTBOUND_MEDIA_ERROR, OUTBOUND_MEDIA_TYPE } from './outbound-media.constants';
import { InboxRealtimeService } from './inbox-realtime.service';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { CHANNEL_CONNECTION_ERROR, CHANNEL_MESSAGE_QUOTA_ERROR } from '../channels/channels.constants';
import { INBOX_CONTACT_RECONCILIATION_ERROR_CODE, INBOX_CONTACT_RECONCILIATION_RESULT, INBOX_REPLY_SNIPPET_ERROR_CODE, INBOX_REPLY_SNIPPET_ERROR_CODES } from './inbox.constants';
import { ConversationGroupParticipantsResultDto, ConversationTagDto, InboxReplySnippetCreateCommandDto, InboxReplySnippetDeleteCommandDto, InboxReplySnippetDeletedDto, InboxReplySnippetDto, InboxReplySnippetsResultDto, InboxReplySnippetUpdateCommandDto, type CreateInboxReplySnippetInputDto, type UpdateInboxReplySnippetInputDto } from './inbox.dto';
import { EvolutionProfilePictureAdapter, ProfilePictureUnavailableError } from './evolution-profile-picture.adapter';
import { EvolutionLabelsAdapter } from './evolution-labels.adapter';

const PROFILE_PICTURE_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const PROFILE_PICTURE_MISS_CACHE_MS = 24 * 60 * 60 * 1000;
type NotModifiedProfilePicture = { notModified: true; etag: string };
type CachedProfilePicture = { stream: Awaited<ReturnType<MediaStorage['read']>>; mimeType: string; etag: string | null };
function profilePictureEtag(fetchedAt: Date | null): string | null {
  return fetchedAt ? `W/"profile-picture-${fetchedAt.getTime()}"` : null;
}
function matchesIfNoneMatch(header: string | undefined, etag: string | null): boolean {
  return Boolean(header && etag && header.split(',').some((candidate) => candidate.trim() === '*' || candidate.trim() === etag));
}

interface SendHumanMessageCommand {
  organizationId: string;
  userId: string;
  conversationId: string;
  bodyText: string | null;
  idempotencyKey: string;
  correlationId: string | null;
  media: PreparedOutboundMedia | null;
  contact: SendConversationContactDto | null;
  location: import('./channel-messaging-adapter').LocationMessageFields | null;
  poll?: import('./channel-messaging-adapter').PollMessageFields | null;
  interactive?: import('./channel-messaging-adapter').InteractiveMessageFields | null;
  isPlatformOrganizationContext: boolean;
  targetMessageId?: string | null;
  mode?: 'reply' | 'reaction';
  allowLeadQueueSend?: boolean;
  leadId?: string | null;
  leadContactId?: string | null;
}

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);
  private readonly profilePictureRequests = new Map<string, Promise<void>>();
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: InboxRepository, private readonly tagRepo: InboxTagRepository, private readonly snippets: InboxReplySnippetRepository, private readonly messageRepo: InboxMessageRepository, private readonly credentialResolver: ChannelCredentialResolverService, private readonly messagingAdapters: ChannelMessagingAdapterRegistry, private readonly realtime: InboxRealtimeService, @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage, private readonly profilePictures: EvolutionProfilePictureAdapter, private readonly evolutionLabels: EvolutionLabelsAdapter, private readonly linkPreview: LinkPreviewService) {}

  async profilePicture(request: ApiRequestDto, conversationId: string, ifNoneMatch?: string): Promise<NotModifiedProfilePicture | CachedProfilePicture | null> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const target = await this.repository.getProfilePictureTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!target) {
      const group = await this.repository.getGroupProfilePictureTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
      if (!group) return null;
      const cached = group.storageKey && group.mimeType && group.fetchedAt && Date.now() - group.fetchedAt.getTime() < PROFILE_PICTURE_CACHE_MS;
      if (cached) {
        const etag = profilePictureEtag(group.fetchedAt);
        if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) return { notModified: true, etag };
        try { return { stream: await this.storage.read(group.storageKey!), mimeType: group.mimeType!, etag }; } catch { /* Refresh the provider cache. */ }
      }
      if (!group.storageKey && group.fetchedAt && Date.now() - group.fetchedAt.getTime() < PROFILE_PICTURE_MISS_CACHE_MS) return null;
      const requestKey = `${context.organizationId}:group:${conversationId}`;
      let pending = this.profilePictureRequests.get(requestKey);
      if (!pending) {
        pending = (async () => {
          const credentials = await this.credentialResolver.resolve(context.organizationId, group.channelId, group.credentials);
          if (credentials.provider !== CHANNEL_PROVIDER.evolution) return;
          const photo = await this.profilePictures.fetch(group.instanceName, group.recipientId, credentials);
          const fetchedAt = new Date();
          if (!photo) await this.repository.saveGroupProfilePicture(context.organizationId, group.channelId, group.recipientId, null, null, fetchedAt);
          else {
            const storageKey = await this.storage.putGroupProfilePicture(context.organizationId, conversationId, photo.content, photo.mimeType);
            await this.repository.saveGroupProfilePicture(context.organizationId, group.channelId, group.recipientId, storageKey, photo.mimeType, fetchedAt);
          }
        })().finally(() => this.profilePictureRequests.delete(requestKey));
        this.profilePictureRequests.set(requestKey, pending);
      }
      await pending;
      const refreshed = await this.repository.getGroupProfilePictureTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
      if (!refreshed?.storageKey || !refreshed.mimeType) return null;
      const etag = profilePictureEtag(refreshed.fetchedAt);
      if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) return { notModified: true, etag };
      return { stream: await this.storage.read(refreshed.storageKey), mimeType: refreshed.mimeType, etag };
    }
    if (!target) return null;
    const now = Date.now();
    const checkedAt = target.fetchedAt?.getTime() ?? 0;
    const cacheWindow = target.storageKey ? PROFILE_PICTURE_CACHE_MS : PROFILE_PICTURE_MISS_CACHE_MS;
    if (target.storageKey && target.mimeType && now - checkedAt < cacheWindow) {
      const etag = profilePictureEtag(target.fetchedAt);
      if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) return { notModified: true, etag };
      try { return { stream: await this.storage.read(target.storageKey), mimeType: target.mimeType, etag }; } catch { /* Refresh below and retain a stable service error if unavailable. */ }
    } else if (!target.storageKey && target.fetchedAt && now - checkedAt < cacheWindow) {
      return null;
    }

    const requestKey = `${context.organizationId}:${target.personId}`;
    let pending = this.profilePictureRequests.get(requestKey);
    if (!pending) {
      pending = (async () => {
        const credentials = await this.credentialResolver.resolve(context.organizationId, target.channelId, target.credentials);
        if (credentials.provider !== CHANNEL_PROVIDER.evolution) return;
        const photo = await this.profilePictures.fetch(target.instanceName, target.recipientId, credentials);
        if (!photo) {
          await this.repository.saveProfilePicture(context.organizationId, target.personId, null, null, new Date());
          return;
        }
        const storageKey = await this.storage.putProfilePicture(context.organizationId, target.personId, photo.content, photo.mimeType);
        await this.repository.saveProfilePicture(context.organizationId, target.personId, storageKey, photo.mimeType, new Date());
      })().finally(() => this.profilePictureRequests.delete(requestKey));
      this.profilePictureRequests.set(requestKey, pending);
    }
    try { await pending; }
    catch (error: unknown) {
      this.logger.warn(JSON.stringify({ event: 'inbox_profile_picture', outcome: 'unavailable', organizationId: context.organizationId, conversationId, stage: error instanceof ProfilePictureUnavailableError ? error.stage : 'provider_or_storage', reason: error instanceof ProfilePictureUnavailableError ? error.reason : error instanceof Error ? error.name.slice(0, 80) : 'unknown_error' }));
      if (target.storageKey && target.mimeType) {
        const etag = profilePictureEtag(target.fetchedAt);
        if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) return { notModified: true, etag };
        try { return { stream: await this.storage.read(target.storageKey), mimeType: target.mimeType, etag }; } catch { /* Return the stable unavailable response below. */ }
      }
      throw new ServiceUnavailableException({ code: 'PROFILE_PICTURE_UNAVAILABLE', message: 'The profile picture is temporarily unavailable.' });
    }
    const refreshed = await this.repository.getProfilePictureTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!refreshed?.storageKey || !refreshed.mimeType) return null;
    const etag = profilePictureEtag(refreshed.fetchedAt);
    if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) return { notModified: true, etag };
    try { return { stream: await this.storage.read(refreshed.storageKey), mimeType: refreshed.mimeType, etag }; }
    catch (error: unknown) {
      this.logger.warn(JSON.stringify({ event: 'inbox_profile_picture', outcome: 'unavailable', organizationId: context.organizationId, conversationId, stage: 'storage_read', reason: error instanceof Error ? error.name.slice(0, 80) : 'unknown_error' }));
      throw new ServiceUnavailableException({ code: 'PROFILE_PICTURE_UNAVAILABLE', message: 'The profile picture is temporarily unavailable.' });
    }
  }
  async events(request: ApiRequestDto): Promise<Observable<MessageEvent>> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    return this.realtime.stream(context.organizationId, context.userId);
  }
  async setTypingPresence(request: ApiRequestDto, conversationId: string, input: ConversationTypingPresenceInputDto): Promise<{ supported: boolean }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const target = await this.repository.getTypingPresenceTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!target || target.provider !== CHANNEL_PROVIDER.evolution) return { supported: false };
    try {
      const credentials = await this.credentialResolver.resolve(context.organizationId, target.channelId, target.credentials);
      if (credentials.provider !== CHANNEL_PROVIDER.evolution) return { supported: false };
      await this.messagingAdapters.sendPresence({ providerChannelId: target.providerChannelId, recipientPhone: target.recipientPhone, credentials, state: input.state });
      return { supported: true };
    } catch {
      return { supported: false };
    }
  }
  async setWhatsappContactBlocked(request: ApiRequestDto, conversationId: string, blocked: boolean): Promise<{ conversationId: string; blocked: boolean }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const target = await this.repository.getContactBlockTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!target) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (target.provider !== CHANNEL_PROVIDER.evolution || target.conversationType !== 'direct') throw new BadRequestException({ code: 'WHATSAPP_CONTACT_BLOCK_UNSUPPORTED', message: 'Blocking contacts is available for direct chats connected through Evolution API.' });
    if (!target.phone || !target.channelId || !target.instanceName || !target.ciphertext || !target.iv || !target.authTag) throw new BadRequestException({ code: 'WHATSAPP_CONTACT_PHONE_MISSING', message: 'A valid contact phone number and configured WhatsApp channel are required.' });
    const number = target.phone.replace(/\D/g, '');
    if (number.length < 8 || number.length > 15) throw new BadRequestException({ code: 'WHATSAPP_CONTACT_PHONE_INVALID', message: 'The contact needs a valid WhatsApp phone number.' });
    const credentials = await this.credentialResolver.resolve(context.organizationId, target.channelId, { ciphertext: target.ciphertext, iv: target.iv, authTag: target.authTag });
    if (credentials.provider !== CHANNEL_PROVIDER.evolution) throw new BadRequestException({ code: 'WHATSAPP_CONTACT_BLOCK_UNSUPPORTED', message: 'Blocking contacts is available for direct chats connected through Evolution API.' });
    await this.evolutionLabels.setContactBlocked(target.instanceName, number, blocked, credentials);
    if (!await this.repository.saveContactBlockState({ organizationId: context.organizationId, conversationId, actorUserId: context.userId, correlationId: request.correlationId, blocked })) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return { conversationId, blocked };
  }
  async setArchived(request: ApiRequestDto, conversationId: string, archived: boolean): Promise<{ conversationId: string; archived: boolean }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (!await this.repository.setConversationArchived({ organizationId: context.organizationId, conversationId, userId: context.userId, archived, isPlatformOrganizationContext: context.isPlatformOrganizationContext })) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return { conversationId, archived };
  }
  async setPinned(request: ApiRequestDto, conversationId: string, pinned: boolean): Promise<{ conversationId: string; pinned: boolean }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (!await this.repository.setConversationPinned({ organizationId: context.organizationId, conversationId, userId: context.userId, pinned, isPlatformOrganizationContext: context.isPlatformOrganizationContext })) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return { conversationId, pinned };
  }
  async setMuted(request: ApiRequestDto, conversationId: string, muted: boolean): Promise<{ conversationId: string; muted: boolean }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (!await this.repository.setConversationMuted({ organizationId: context.organizationId, conversationId, userId: context.userId, muted, isPlatformOrganizationContext: context.isPlatformOrganizationContext })) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return { conversationId, muted };
  }
  async list(request: ApiRequestDto, query: ListConversationsQueryDto): Promise<ConversationPageDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    return this.repository.list(new ConversationRepositoryListDto(context.organizationId, context.userId, canManageAll, query));
  }
  async unreadCount(request: ApiRequestDto): Promise<{ count: number }> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    return { count: await this.repository.countUnread(context.organizationId, context.userId, canManageAll) };
  }
  async startFromLead(request: ApiRequestDto, input: StartLeadConversationInputDto): Promise<StartedLeadConversationDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const result = await this.repository.startFromLead(new StartLeadConversationRepositoryDto(context.organizationId, context.userId, input, canManageAll, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'LEAD_CONVERSATION_TARGET_NOT_FOUND', message: 'The lead, contact, or channel is unavailable in the active organization.' });
    if (result === 'not_ready') throw new ConflictException({ code: 'LEAD_NOT_READY_FOR_OUTREACH', message: 'This lead is not ready for a new outbound conversation.' });
    if (result === 'outreach_permission_required') throw new ConflictException({ code: 'LEAD_OUTREACH_PERMISSION_REQUIRED', message: 'Review and approve contact permission before starting a new conversation.' });
    if (result === 'outreach_blocked') throw new ConflictException({ code: 'LEAD_CONTACT_OUTREACH_BLOCKED', message: 'This contact is blocked from outreach.' });
    if (result === 'channel_unavailable') throw new ConflictException({ code: 'LEAD_CONVERSATION_CHANNEL_UNAVAILABLE', message: 'Choose an active, configured WhatsApp channel with outbound access.' });
    if (result === 'recipient_landline') throw new BadRequestException({ code: 'RECIPIENT_PHONE_LANDLINE', message: 'The contact phone number is a landline and cannot receive WhatsApp messages.' });
    if (result === 'forbidden') throw new ForbiddenException({ code: 'LEAD_CONVERSATION_ACCESS_DENIED', message: 'The current user cannot access this lead or business line.' });
    if (typeof result === 'object' && 'code' in result) throw new ConflictException({ code: 'LEAD_CONVERSATION_OWNED_BY_ANOTHER_USER', message: result.ownerName ? `The existing conversation belongs to ${result.ownerName}. Transfer it before sending a new message.` : 'The existing conversation belongs to another user. Transfer it before sending a new message.', ownerName: result.ownerName });
    return result;
  }
  async sendLeadFirstMessage(request: ApiRequestDto, input: SendLeadFirstMessageInputDto): Promise<{ conversationId: string; existing: boolean; message: MessageRecordDto }> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const started = await this.startFromLead(request, { leadId: input.leadId, leadContactId: input.leadContactId, channelId: input.channelId });
    const message = await this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId: started.conversationId, bodyText: input.bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: null, location: null, isPlatformOrganizationContext: context.isPlatformOrganizationContext, allowLeadQueueSend: true, leadId: input.leadId, leadContactId: input.leadContactId });
    return { conversationId: started.conversationId, existing: started.existing, message };
  }
  async channels(request: ApiRequestDto) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    return this.repository.listChannels(context.organizationId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES));
  }
  async tags(request: ApiRequestDto) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    return this.tagRepo.listTags(context.organizationId);
  }
  async replySnippets(request: ApiRequestDto, businessLineId: string): Promise<InboxReplySnippetsResultDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const canManage = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const data = await this.snippets.listReplySnippets(context.organizationId, businessLineId, context.userId, canManage);
    if (!data) throw new NotFoundException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.listNotFound, message: 'Reply snippets are unavailable in the active business line.' });
    return new InboxReplySnippetsResultDto(businessLineId, canManage, data);
  }
  async createReplySnippet(request: ApiRequestDto, input: CreateInboxReplySnippetInputDto): Promise<InboxReplySnippetDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.managementForbidden, message: 'Only organization managers can manage reply snippets.' });
    const result = await this.snippets.createReplySnippet(new InboxReplySnippetCreateCommandDto(context.organizationId, context.userId, request.correlationId, input));
    if (result === 'not_found') throw new NotFoundException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.businessLineNotFound, message: 'The business line is unavailable in the active organization.' });
    if (result === 'title_conflict') throw new ConflictException({ code: INBOX_REPLY_SNIPPET_ERROR_CODE.titleAlreadyExists, message: 'A reply snippet with this title already exists in the business line.' });
    return result;
  }
  async updateReplySnippet(request: ApiRequestDto, snippetId: string, input: UpdateInboxReplySnippetInputDto): Promise<InboxReplySnippetDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.managementForbidden, message: 'Only organization managers can manage reply snippets.' });
    const result = await this.snippets.updateReplySnippet(new InboxReplySnippetUpdateCommandDto(context.organizationId, context.userId, request.correlationId, snippetId, input));
    if (result === 'not_found') throw new NotFoundException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.notFound, message: 'The reply snippet is unavailable in the active organization.' });
    if (result === 'title_conflict') throw new ConflictException({ code: INBOX_REPLY_SNIPPET_ERROR_CODE.titleAlreadyExists, message: 'A reply snippet with this title already exists in the business line.' });
    return result;
  }
  async deleteReplySnippet(request: ApiRequestDto, snippetId: string): Promise<InboxReplySnippetDeletedDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.managementForbidden, message: 'Only organization managers can manage reply snippets.' });
    const deleted = await this.snippets.deleteReplySnippet(new InboxReplySnippetDeleteCommandDto(context.organizationId, context.userId, request.correlationId, snippetId));
    if (!deleted) throw new NotFoundException({ code: INBOX_REPLY_SNIPPET_ERROR_CODES.notFound, message: 'The reply snippet is unavailable in the active organization.' });
    return new InboxReplySnippetDeletedDto(true);
  }
  async assignees(request: ApiRequestDto) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    return this.repository.listAssignees(context.organizationId);
  }
  async followUpAssignees(request: ApiRequestDto, conversationId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const assignees = await this.repository.listFollowUpAssignees(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!assignees) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization or has no active business line.' });
    return assignees;
  }
  async messages(request: ApiRequestDto, conversationId: string, query: { limit: number; offset: number; search: string }): Promise<MessageRecordDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const records = await this.messageRepo.listMessages(new ConversationMessagesQueryDto(context.organizationId, conversationId, context.userId, query.limit, query.offset, query.search, context.isPlatformOrganizationContext));
    if (!records) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return records;
  }
  async hideMessage(request: ApiRequestDto, conversationId: string, messageId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const hidden = await this.messageRepo.hideMessageForUser({ organizationId: context.organizationId, conversationId, messageId, userId: context.userId, correlationId: request.correlationId, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
    if (!hidden) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message was not found in the active conversation.' });
    return { hidden: true };
  }

  async retryMessage(request: ApiRequestDto, conversationId: string, messageId: string): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const { organizationId, userId, isPlatformOrganizationContext } = context;
    const correlationId = request.correlationId;
    const prepared = await this.messageRepo.prepareMessageRetry({ organizationId, conversationId, messageId, userId, isPlatformOrganizationContext });
    if (prepared === 'not_found') throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'The message was not found.' });
    if (prepared === 'not_failed') throw new ConflictException({ code: 'MESSAGE_NOT_FAILED', message: 'Only failed messages can be retried.' });
    if (prepared === 'no_body') throw new BadRequestException({ code: 'MESSAGE_NO_BODY', message: 'Only text messages can be retried.' });
    if (prepared === 'channel_unavailable') throw new ConflictException({ code: 'CHANNEL_UNAVAILABLE', message: 'The conversation has no active WhatsApp channel.' });
    if (prepared === 'credentials_missing') throw new ConflictException({ code: 'CHANNEL_CREDENTIALS_MISSING', message: 'Configure credentials for the WhatsApp channel before replying.' });
    if (prepared === 'recipient_missing') throw new BadRequestException({ code: 'RECIPIENT_PHONE_MISSING', message: 'The contact needs a valid phone number before sending.' });
    if (prepared === 'recipient_landline') throw new BadRequestException({ code: 'RECIPIENT_PHONE_LANDLINE', message: 'The contact phone number is a landline and cannot receive WhatsApp messages.' });
    if (prepared === CHANNEL_CONNECTION_ERROR.unavailable) throw new ConflictException({ code: CHANNEL_CONNECTION_ERROR.unavailable, message: 'The Evolution API instance is not connected. Restore its connection before sending.' });
    const credentials = await this.credentialResolver.resolve(organizationId, prepared.channelId, prepared.credentials);
    const destination = { providerChannelId: prepared.providerChannelId, recipientPhone: prepared.recipientPhone, credentials, organizationId, channelId: prepared.channelId, messageId: prepared.messageId, correlationId };
    let delivery: { deliveryState: 'accepted' | 'failed' | 'unknown'; externalMessageId: string | null };
    try {
      delivery = await this.messagingAdapters.sendText({ ...destination, bodyText: prepared.bodyText, targetMessage: null, mode: 'reply' });
    } catch (error) {
      this.logger.error(JSON.stringify({ event: 'whatsapp_retry_execution_failure', provider: prepared.provider, errorCode: error instanceof Error && /^[A-Z0-9_]{1,40}$/.test(error.message) ? error.message : error instanceof Error ? error.name : 'RETRY_EXECUTION_FAILED', organizationId, channelId: prepared.channelId, messageId: prepared.messageId, correlationId }));
      delivery = { deliveryState: 'failed', externalMessageId: null };
    }
    const updated = await this.messageRepo.updateMessageDelivery(new ConversationMessageDeliveryDto(organizationId, prepared.messageId, userId, delivery.deliveryState, delivery.externalMessageId, correlationId, null));
    if (!updated) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'The outbound message could not be found.' });
    return updated;
  }

  async editMessage(request: ApiRequestDto, conversationId: string, messageId: string, bodyText: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const prepared = await this.messageRepo.prepareProviderMessageMutation({ organizationId: context.organizationId, conversationId, messageId, userId: context.userId, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
    if (prepared === 'not_found') throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message was not found in the active conversation.' });
    if (prepared === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_NOT_OWNED', message: 'Take ownership of the conversation before editing a message.' });
    if (prepared === 'automation_not_human') throw new ConflictException({ code: 'CONVERSATION_NOT_HUMAN', message: 'Switch the conversation to human mode before editing a message.' });
    if (prepared === 'target_message_unavailable') throw new ConflictException({ code: 'MESSAGE_NOT_EDITABLE', message: 'Only a confirmed outbound message can be edited.' });
    if (prepared === 'channel_unavailable') throw new ConflictException({ code: 'CHANNEL_UNAVAILABLE', message: 'The WhatsApp channel is unavailable.' });
    if (prepared === 'credentials_missing') throw new ConflictException({ code: 'CHANNEL_CREDENTIALS_MISSING', message: 'Configure credentials for the WhatsApp channel before editing a message.' });
    if (prepared.provider !== CHANNEL_PROVIDER.evolution) throw new ConflictException({ code: 'MESSAGE_EDIT_UNSUPPORTED', message: 'This channel does not support editing messages.' });
    const credentials = await this.credentialResolver.resolve(context.organizationId, prepared.channelId, prepared.credentials);
    const result = await this.messagingAdapters.editMessage({ providerChannelId: prepared.providerChannelId, recipientPhone: prepared.recipientPhone, credentials, organizationId: context.organizationId, channelId: prepared.channelId, messageId, correlationId: request.correlationId, targetMessage: prepared.targetMessage, bodyText });
    if (result === 'unsupported') throw new ConflictException({ code: 'MESSAGE_EDIT_UNSUPPORTED', message: 'This channel does not support editing messages.' });
    if (result === 'unknown') throw new ServiceUnavailableException({ code: 'MESSAGE_EDIT_RESULT_UNKNOWN', message: 'The provider did not confirm the edit. Refresh the conversation before retrying.' });
    if (result === 'failed') throw new ConflictException({ code: 'MESSAGE_EDIT_REJECTED', message: 'The WhatsApp provider rejected the edit.' });
    const edited = await this.messageRepo.commitProviderMessageEdit({ organizationId: context.organizationId, conversationId, messageId, externalMessageId: prepared.targetMessage.externalMessageId, userId: context.userId, bodyText, correlationId: request.correlationId, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
    if (!edited) throw new ConflictException({ code: 'MESSAGE_EDIT_LOCAL_SYNC_FAILED', message: 'The provider accepted the edit. Refresh the conversation to synchronize its state.' });
    return { edited: true };
  }

  async deleteMessageForEveryone(request: ApiRequestDto, conversationId: string, messageId: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const prepared = await this.messageRepo.prepareProviderMessageMutation({ organizationId: context.organizationId, conversationId, messageId, userId: context.userId, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
    if (prepared === 'not_found') throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message was not found in the active conversation.' });
    if (prepared === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_NOT_OWNED', message: 'Take ownership of the conversation before deleting a message.' });
    if (prepared === 'automation_not_human') throw new ConflictException({ code: 'CONVERSATION_NOT_HUMAN', message: 'Switch the conversation to human mode before deleting a message.' });
    if (prepared === 'target_message_unavailable') throw new ConflictException({ code: 'MESSAGE_NOT_DELETABLE', message: 'Only a confirmed outbound message can be deleted for everyone.' });
    if (prepared === 'channel_unavailable') throw new ConflictException({ code: 'CHANNEL_UNAVAILABLE', message: 'The WhatsApp channel is unavailable.' });
    if (prepared === 'credentials_missing') throw new ConflictException({ code: 'CHANNEL_CREDENTIALS_MISSING', message: 'Configure credentials for the WhatsApp channel before deleting a message.' });
    if (prepared.provider !== CHANNEL_PROVIDER.evolution) throw new ConflictException({ code: 'MESSAGE_DELETE_UNSUPPORTED', message: 'This channel does not support deleting messages for everyone.' });
    const credentials = await this.credentialResolver.resolve(context.organizationId, prepared.channelId, prepared.credentials);
    const result = await this.messagingAdapters.deleteMessageForEveryone({ providerChannelId: prepared.providerChannelId, recipientPhone: prepared.recipientPhone, credentials, organizationId: context.organizationId, channelId: prepared.channelId, messageId, correlationId: request.correlationId, targetMessage: prepared.targetMessage });
    if (result === 'unsupported') throw new ConflictException({ code: 'MESSAGE_DELETE_UNSUPPORTED', message: 'This channel does not support deleting messages for everyone.' });
    if (result === 'unknown') throw new ServiceUnavailableException({ code: 'MESSAGE_DELETE_RESULT_UNKNOWN', message: 'The provider did not confirm deletion. Refresh the conversation before retrying.' });
    if (result === 'failed') throw new ConflictException({ code: 'MESSAGE_DELETE_REJECTED', message: 'The WhatsApp provider rejected the deletion.' });
    const deleted = await this.messageRepo.commitProviderMessageDelete({ organizationId: context.organizationId, conversationId, messageId, externalMessageId: prepared.targetMessage.externalMessageId, userId: context.userId, correlationId: request.correlationId, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
    if (!deleted) throw new ConflictException({ code: 'MESSAGE_DELETE_LOCAL_SYNC_FAILED', message: 'The provider accepted deletion. Refresh the conversation to synchronize its state.' });
    return { deleted: true };
  }
  async groupParticipants(request: ApiRequestDto, conversationId: string): Promise<ConversationGroupParticipantsResultDto> {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const target = await this.repository.getGroupParticipantsTarget(context.organizationId, conversationId, context.userId, context.isPlatformOrganizationContext);
    if (!target) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Group conversation was not found in the active organization.' });
    if (target.provider !== 'evolution' && target.provider !== 'whatsapp_cloud_api') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Group conversation was not found in the active organization.' });
    // Provider recipient IDs are opaque in the Inbox domain. Each adapter validates
    // its own identifier format (Evolution JIDs vs Meta group IDs).
    if (!target.providerChannelId || !target.groupJid || target.groupJid.length > 300 || !target.credentialsCiphertext || !target.credentialsIv || !target.credentialsAuthTag) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Group conversation was not found in the active organization.' });
    const credentials = await this.credentialResolver.resolve(context.organizationId, target.channelId, { ciphertext: target.credentialsCiphertext, iv: target.credentialsIv, authTag: target.credentialsAuthTag });
    if (credentials.provider !== target.provider) throw new BadRequestException({ code: 'CHANNEL_PROVIDER_MISMATCH', message: 'The channel provider configuration is invalid.' });
    let result: Awaited<ReturnType<ChannelMessagingAdapterRegistry['listGroupParticipants']>>;
    try {
      result = await this.messagingAdapters.listGroupParticipants({ providerChannelId: target.providerChannelId, groupJid: target.groupJid, credentials });
    } catch (error) {
      const cached = await this.repository.listStoredGroupParticipants(context.organizationId, conversationId, target.provider);
      if (cached.length > 0) return new ConversationGroupParticipantsResultDto(true, cached, true);
      throw error;
    }
    if (!result.supported) return new ConversationGroupParticipantsResultDto(false, []);
    const participants = await this.repository.syncGroupParticipantsSnapshot({ organizationId: context.organizationId, conversationId, provider: target.provider, participants: result.participants });
    return new ConversationGroupParticipantsResultDto(true, participants);
  }
  async markRead(request: ApiRequestDto, conversationId: string, input: MarkConversationReadInputDto) {
    const context = await this.tenantAccess.require(request, 'read', 'inbox');
    const result = await this.messageRepo.markRead(new ConversationReadDto(context.organizationId, conversationId, context.userId, input.lastInboundMessageId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'invalid_message') throw new BadRequestException({ code: 'INVALID_READ_CURSOR', message: 'The read cursor must reference an inbound message in this conversation.' });
    if (result.advanced && result.cursorExternalMessageId) void this.syncReadReceipt(context.organizationId, conversationId, result.cursorExternalMessageId, request.correlationId);
    return result;
  }

  private async syncReadReceipt(organizationId: string, conversationId: string, externalMessageId: string, correlationId: string | null) {
    try {
      const target = await this.messageRepo.getReadReceiptTarget(organizationId, conversationId, externalMessageId);
      if (!target) return;
      const credentials = await this.credentialResolver.resolve(organizationId, target.channelId, target.credentials);
      await this.messagingAdapters.sendReadReceipt({ providerChannelId: target.providerChannelId, externalConversationId: target.externalConversationId, externalMessageId: target.externalMessageId, credentials });
    } catch (error: unknown) {
      this.logger.warn(JSON.stringify({ event: 'inbox_read_receipt_sync_failed', organizationId, conversationId, correlationId, reason: error instanceof Error ? error.name : 'unknown_error' }));
    }
  }

  async getLinkPreview(request: ApiRequestDto, rawUrl: string): Promise<LinkPreviewDto | null> {
    await this.tenantAccess.require(request, 'read', 'inbox');
    return this.linkPreview.getLinkPreview(rawUrl);
  }
  async claim(request: ApiRequestDto, conversationId: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.repository.claim(new ConversationControlDto(context.organizationId, conversationId, context.userId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'owned') throw new ConflictException({ code: 'CONVERSATION_ALREADY_ASSIGNED', message: 'Another teammate already owns this conversation.' });
    return result;
  }
  async release(request: ApiRequestDto, conversationId: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (!await this.repository.isAssistantEnabled(context.organizationId, conversationId)) throw new ConflictException({ code: 'ASSISTANT_AGENT_DISABLED', message: 'Enable the reply agent for this business line before returning the conversation to automated handling.' });
    const result = await this.repository.release(new ConversationControlDto(context.organizationId, conversationId, context.userId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'owned') throw new ConflictException({ code: 'CONVERSATION_OWNED_BY_ANOTHER_USER', message: 'Only the current owner can release this conversation.' });
    return result;
  }
  async assign(request: ApiRequestDto, conversationId: string, input: AssignConversationDto) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.repository.assign(new ConversationAssignDto(context.organizationId, conversationId, context.userId, input.ownerUserId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'owned') throw new ConflictException({ code: 'CONVERSATION_OWNED_BY_ANOTHER_USER', message: 'Only the current owner can transfer this conversation.' });
    if (result === 'invalid_assignee') throw new BadRequestException({ code: 'INVALID_CONVERSATION_ASSIGNEE', message: 'The assignee must be an active member of the current organization.' });
    return result;
  }
  async setAutomationMode(request: ApiRequestDto, conversationId: string, mode: ConversationAutomationMode) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (mode === 'assistant' && !await this.repository.isAssistantEnabled(context.organizationId, conversationId)) throw new ConflictException({ code: 'ASSISTANT_AGENT_DISABLED', message: 'Enable Assistant for this business line before returning the conversation to automated handling.' });
    const result = await this.repository.setAutomationMode(new ConversationAutomationUpdateDto(context.organizationId, conversationId, context.userId, mode, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'owned') throw new ConflictException({ code: 'CONVERSATION_OWNED_BY_ANOTHER_USER', message: 'Only the current owner can change this conversation automation mode.' });
    return result;
  }
  async setStatus(request: ApiRequestDto, conversationId: string, input: ConversationStatusUpdateInputDto) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.repository.setStatus(new ConversationStatusUpdateDto(context.organizationId, conversationId, context.userId, input.status, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the current conversation owner can change its status.' });
    return result;
  }
  async restoreReplyAssessment(request: ApiRequestDto, conversationId: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.repository.restoreReplyAssessment(new ConversationReplyAssessmentRestoreDto(context.organizationId, conversationId, context.userId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the current conversation owner can update its reply assessment.' });
    if (result === 'not_restorable') throw new ConflictException({ code: 'REPLY_ASSESSMENT_NOT_RESTORABLE', message: 'The latest reply assessment is not marked as resolved by the assistant.' });
    return result;
  }
  async reconcileContact(request: ApiRequestDto, conversationId: string, input: ReconcileConversationContactInputDto) {
    const context = await this.tenantAccess.require(request, 'linkContact', 'inbox');
    const result = await this.repository.reconcileContact(new ConversationContactReconcileDto(context.organizationId, conversationId, context.userId, input.leadId, input.name, input.phone, input.isPrimary, input.isInterested, request.correlationId, context.isPlatformOrganizationContext));
    if (result === INBOX_CONTACT_RECONCILIATION_RESULT.notFound) throw new NotFoundException({ code: INBOX_CONTACT_RECONCILIATION_ERROR_CODE.notFound, message: 'Conversation or lead was not found in the active organization.' });
    if (result === INBOX_CONTACT_RECONCILIATION_RESULT.missingContact) throw new ConflictException({ code: INBOX_CONTACT_RECONCILIATION_ERROR_CODE.missingContact, message: 'This conversation has no contact to associate.' });
    if (result === INBOX_CONTACT_RECONCILIATION_RESULT.invalidPhone) throw new BadRequestException({ code: INBOX_CONTACT_RECONCILIATION_ERROR_CODE.invalidPhone, message: 'Enter a valid international phone number.' });
    if (result === INBOX_CONTACT_RECONCILIATION_RESULT.contactSharedAcrossLines) throw new ConflictException({ code: INBOX_CONTACT_RECONCILIATION_ERROR_CODE.contactSharedAcrossLines, message: 'This contact is linked to another business line. Update the shared contact from an organization management workflow.' });
    if (result === INBOX_CONTACT_RECONCILIATION_RESULT.changedConcurrently) throw new ConflictException({ code: INBOX_CONTACT_RECONCILIATION_ERROR_CODE.changedConcurrently, message: 'This contact changed while it was being reconciled. Refresh and try again.' });
    return result;
  }
  async updateContactDetails(request: ApiRequestDto, conversationId: string, input: UpdateConversationContactDetailsInputDto) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.repository.updateContactDetails(new ConversationContactDetailsUpdateDto(context.organizationId, conversationId, context.userId, input.name, input.email || null, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'missing_contact') throw new ConflictException({ code: 'CONVERSATION_CONTACT_MISSING', message: 'This conversation has no contact to update.' });
    if (typeof result === 'object' && 'outcome' in result && result.outcome === 'contact_shared_across_lines') throw new ConflictException({ code: 'CONTACT_SHARED_ACROSS_BUSINESS_LINES', message: 'This contact is linked to another business line and cannot be edited here.', businessLineNames: (result as { outcome: string; businessLineNames: string[] }).businessLineNames });
    return result;
  }
  async createOpportunityFromConversation(request: ApiRequestDto, conversationId: string, input: CreateConversationOpportunityInputDto) {
    const context = await this.tenantAccess.require(request, 'create', 'pipeline');
    const result = await this.repository.createOpportunityFromConversation(new ConversationOpportunityCreateDto(context.organizationId, conversationId, context.userId, input, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), context.isPlatformOrganizationContext, request.correlationId));
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the conversation owner can create an opportunity from it.' });
    if (result === 'conversation_linked_elsewhere') throw new ConflictException({ code: 'CONVERSATION_OPPORTUNITY_CONFLICT', message: 'This conversation is already linked to a different opportunity.' });
    if (result === 'lead_unavailable') throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Choose a lead in the same business line as this conversation.' });
    if (result === 'business_line_pipeline_unavailable') throw new ConflictException({ code: 'BUSINESS_LINE_PIPELINE_UNAVAILABLE', message: 'Configure an active default pipeline for this conversation’s business line before creating an opportunity.' });
    if (result === 'lead_selection_required') throw new ConflictException({ code: 'LEAD_SELECTION_REQUIRED', message: 'This contact is linked to multiple leads. Select the correct lead before continuing.' });
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    return result;
  }
  async createFollowUpTask(request: ApiRequestDto, conversationId: string, input: CreateConversationFollowUpInputDto) {
    const context = await this.tenantAccess.require(request, 'create', 'leads');
    const result = await this.repository.createConversationFollowUp(new ConversationFollowUpCreateDto(context.organizationId, conversationId, context.userId, input, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'lead_unavailable') throw new NotFoundException({ code: 'LEAD_NOT_FOUND', message: 'Link this conversation to a lead before scheduling a follow-up.' });
    if (result === 'lead_selection_required') throw new ConflictException({ code: 'LEAD_SELECTION_REQUIRED', message: 'This contact is linked to multiple leads. Resolve the correct lead before scheduling a follow-up.' });
    if (result === 'assignee_unavailable') throw new ConflictException({ code: 'FOLLOW_UP_ASSIGNEE_UNAVAILABLE', message: 'Choose an active user assigned to this business line.' });
    return result;
  }
  async sendMessage(request: ApiRequestDto, conversationId: string, input: SendConversationMessageDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    if (input.mode === 'reaction' && (!input.targetMessageId || [...new Intl.Segmenter().segment(input.bodyText)].length !== 1 || !/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(input.bodyText))) throw new BadRequestException({ code: 'INVALID_MESSAGE_REACTION', message: 'A reaction must be a single emoji and target a message.' });
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText: input.bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: null, location: null, isPlatformOrganizationContext: context.isPlatformOrganizationContext, targetMessageId: input.targetMessageId ?? null, mode: input.mode });
  }
  async sendMediaMessage(request: ApiRequestDto, conversationId: string, input: SendConversationMediaDto, file: IncomingMediaFile | undefined): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const media = prepareOutboundMedia(file);
    const bodyText = input.bodyText?.trim() || null;
    if (media.metadata.mediaType === OUTBOUND_MEDIA_TYPE.audio && bodyText) throw new BadRequestException({ code: OUTBOUND_MEDIA_ERROR.audioCaptionUnsupported, message: 'Audio messages cannot include a caption. Send the text separately.' });
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media, contact: null, location: null, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  async sendContactMessage(request: ApiRequestDto, conversationId: string, input: SendConversationContactDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const phoneDigits = input.phoneNumber.replace(/\D/g, '');
    if (phoneDigits.length < 8 || phoneDigits.length > 15 || phoneDigits.startsWith('0')) throw new BadRequestException({ code: 'INVALID_CONTACT_PHONE', message: 'Enter a valid international phone number, including the country code.' });
    const bodyText = [input.fullName, `+${phoneDigits}`, input.organization, input.email, input.url].filter(Boolean).join(' · ');
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: input, location: null, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  async sendLocationMessage(request: ApiRequestDto, conversationId: string, input: SendConversationLocationDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const parts = [input.name, input.address, `${input.latitude}, ${input.longitude}`].filter(Boolean);
    const bodyText = `📍 ${parts.join(' · ')}`;
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: null, location: { latitude: input.latitude, longitude: input.longitude, name: input.name, address: input.address }, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  async sendStickerMessage(request: ApiRequestDto, conversationId: string, file: IncomingMediaFile | undefined): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const media = prepareOutboundSticker(file);
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText: null, idempotencyKey: crypto.randomUUID(), correlationId: request.correlationId, media, contact: null, location: null, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  async sendPollMessage(request: ApiRequestDto, conversationId: string, input: SendConversationPollDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText: input.title, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: null, location: null, poll: { title: input.title, options: input.options, selectableCount: input.selectableCount }, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  async sendInteractiveMessage(request: ApiRequestDto, conversationId: string, input: SendConversationInteractiveDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    return this.sendHumanMessage({ organizationId: context.organizationId, userId: context.userId, conversationId, bodyText: input.bodyText, idempotencyKey: input.idempotencyKey, correlationId: request.correlationId, media: null, contact: null, location: null, interactive: input, isPlatformOrganizationContext: context.isPlatformOrganizationContext });
  }
  private async sendHumanMessage(cmd: SendHumanMessageCommand): Promise<MessageRecordDto> {
    const { organizationId, userId, conversationId, bodyText, idempotencyKey, correlationId, media, contact, location, isPlatformOrganizationContext } = cmd;
    const poll = cmd.poll ?? null;
    const interactive = cmd.interactive ?? null;
    const targetMessageId = cmd.targetMessageId ?? null;
    const mode = cmd.mode ?? 'reply';
    const allowLeadQueueSend = cmd.allowLeadQueueSend ?? false;
    const leadId = cmd.leadId ?? null;
    const leadContactId = cmd.leadContactId ?? null;
    const prepared = await this.messageRepo.prepareMessageSend(new ConversationMessageSendDto(organizationId, conversationId, userId, bodyText, idempotencyKey, correlationId, media?.metadata ?? null, isPlatformOrganizationContext, targetMessageId, mode, allowLeadQueueSend, leadId, leadContactId));
    if (prepared === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (prepared === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the conversation owner can send a human reply.' });
    if (prepared === 'whatsapp_blocked') throw new ConflictException({ code: 'WHATSAPP_CONTACT_BLOCKED', message: 'This contact is blocked on WhatsApp. Unblock the contact before sending.' });
    if (prepared === 'automation_not_human') throw new ConflictException({ code: 'CONVERSATION_NOT_IN_HUMAN_MODE', message: 'Assume the conversation before sending a human reply.' });
    if (prepared === 'channel_unavailable') throw new ConflictException({ code: 'CHANNEL_UNAVAILABLE', message: 'The conversation has no active WhatsApp channel.' });
    if (prepared === 'credentials_missing') throw new ConflictException({ code: 'CHANNEL_CREDENTIALS_MISSING', message: 'Configure credentials for the WhatsApp channel before replying.' });
    if (prepared === 'recipient_missing') throw new BadRequestException({ code: 'RECIPIENT_PHONE_MISSING', message: 'The contact needs a valid phone number before sending.' });
    if (prepared === 'recipient_landline') throw new BadRequestException({ code: 'RECIPIENT_PHONE_LANDLINE', message: 'The contact phone number is a landline and cannot receive WhatsApp messages.' });
    if (prepared === 'target_message_unavailable') throw new BadRequestException({ code: 'TARGET_MESSAGE_UNAVAILABLE', message: 'The selected message cannot be used as a reply or reaction.' });
    if (prepared === 'lead_outreach_reserved') throw new ConflictException({ code: 'LEAD_OUTREACH_RESERVED', message: 'This lead is not eligible for another initial contact.' });
    if (prepared === 'lead_outreach_permission_required') throw new ConflictException({ code: 'LEAD_OUTREACH_PERMISSION_REQUIRED', message: 'Review the lead contact permission before sending an initial message.' });
    if (prepared === CHANNEL_MESSAGE_QUOTA_ERROR.dailyLimitReached) throw new ConflictException({ code: CHANNEL_MESSAGE_QUOTA_ERROR.dailyLimitReached, message: 'The daily message limit for this WhatsApp number has been reached.' });
    if (prepared === CHANNEL_CONNECTION_ERROR.unavailable) throw new ConflictException({ code: CHANNEL_CONNECTION_ERROR.unavailable, message: 'The Evolution API instance is not connected. Restore its connection before sending.' });
    if (prepared.kind === 'duplicate') return prepared.message;
    let delivery: { deliveryState: 'accepted' | 'failed' | 'unknown'; externalMessageId: string | null };
    if (media) {
      let storageKey: string | null = null;
      try {
        storageKey = await this.storage.put(organizationId, media.metadata.id, media.content, media.metadata.mimeType);
        if (!await this.messageRepo.markOutboundAttachmentAvailable(organizationId, prepared.message.id, media.metadata.id, storageKey)) throw new Error('MEDIA_ATTACHMENT_RECORD_MISSING');
      } catch {
        if (storageKey) await this.storage.remove(storageKey).catch(() => undefined);
        await this.messageRepo.markOutboundAttachmentFailed(organizationId, prepared.message.id, media.metadata.id);
        const failed = await this.messageRepo.updateMessageDelivery(new ConversationMessageDeliveryDto(organizationId, prepared.message.id, userId, 'failed', null, correlationId, prepared.firstOutreachLeadId));
        if (!failed) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'The outbound message could not be found.' });
        return failed;
      }
    }
    try {
      const credentials = await this.credentialResolver.resolve(organizationId, prepared.channelId, prepared.credentials);
      if (credentials.provider !== prepared.provider) throw new Error('CHANNEL_CREDENTIAL_PROVIDER_MISMATCH');
      const destination = { providerChannelId: prepared.providerChannelId, recipientPhone: prepared.recipientPhone, credentials, organizationId, channelId: prepared.channelId, messageId: prepared.message.id, correlationId };
      if (poll) {
        const r = await this.messagingAdapters.sendPoll({ ...destination, poll });
        delivery = r === 'unsupported' ? { deliveryState: 'failed', externalMessageId: null } : r;
      } else if (interactive) {
        const r = await this.messagingAdapters.sendInteractive({ ...destination, interactive });
        delivery = r === 'unsupported' ? { deliveryState: 'failed', externalMessageId: null } : r;
      } else if (contact) {
        delivery = await this.messagingAdapters.sendContact({ ...destination, contact });
      } else if (media && media.metadata.mediaType === OUTBOUND_MEDIA_TYPE.sticker) {
        const r = await this.messagingAdapters.sendSticker({ ...destination, media });
        delivery = r === 'unsupported' ? { deliveryState: 'failed', externalMessageId: null } : r;
      } else if (location) {
        const r = await this.messagingAdapters.sendLocation({ ...destination, location });
        delivery = r === 'unsupported' ? { deliveryState: 'failed', externalMessageId: null } : r;
      } else if (media) {
        delivery = await this.messagingAdapters.sendMedia({ ...destination, bodyText: bodyText ?? '', media });
      } else {
        delivery = await this.messagingAdapters.sendText({ ...destination, bodyText: bodyText ?? '', targetMessage: prepared.targetMessage, mode });
      }
    } catch (error) {
      this.logger.error(JSON.stringify({
        event: 'whatsapp_send_execution_failure',
        provider: prepared.provider,
        errorCode: error instanceof Error && /^[A-Z0-9_]{1,40}$/.test(error.message) ? error.message : error instanceof Error ? error.name : 'SEND_EXECUTION_FAILED',
        organizationId,
        channelId: prepared.channelId,
        messageId: prepared.message.id,
        correlationId,
      }));
      delivery = { deliveryState: 'failed', externalMessageId: null };
    }
    const updated = await this.messageRepo.updateMessageDelivery(new ConversationMessageDeliveryDto(organizationId, prepared.message.id, userId, delivery.deliveryState, delivery.externalMessageId, correlationId, prepared.firstOutreachLeadId));
    if (!updated) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'The outbound message could not be found.' });
    return updated;
  }
  async addNote(request: ApiRequestDto, conversationId: string, input: CreateConversationNoteDto): Promise<MessageRecordDto> {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.messageRepo.addNote(new ConversationNoteCreateDto(context.organizationId, conversationId, context.userId, input.bodyText, input.idempotencyKey, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the conversation owner can add an internal note.' });
    return result;
  }
  async addTag(request: ApiRequestDto, conversationId: string, input: CreateConversationTagDto) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    const result = await this.tagRepo.addTag(new ConversationTagMutationDto(context.organizationId, conversationId, context.userId, input.name, input.color, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the conversation owner can add tags.' });
    // Sync to Evolution asynchronously — tag is already saved locally, response is immediate
    const syncContext = { event: 'evolution_tag_add_sync', organizationId: context.organizationId, conversationId, tagId: result.id, correlationId: request.correlationId };
    void this.repository.getEvolutionTagSyncTarget(context.organizationId, conversationId, result.id, context.userId, context.isPlatformOrganizationContext).then(async (target) => {
      if (!target || target.provider !== CHANNEL_PROVIDER.evolution || !target.phone || !target.ciphertext || !target.iv || !target.authTag) return;
      // Destructure narrowed values before async closure — TS loses narrowing inside arrow functions
      const { instanceName, phone, channelId: syncChannelId, ciphertext, iv, authTag } = target;
      try {
        const credentials = await this.credentialResolver.resolve(context.organizationId, syncChannelId, { ciphertext, iv, authTag });
        if (credentials.provider !== CHANNEL_PROVIDER.evolution) return;
        // Retry transient Evolution API failures with exponential backoff (1s, 2s, 4s)
        await retryWithBackoff(async () => {
          const labels = await this.evolutionLabels.list(instanceName, credentials);
          const matchedLabel = labels.find((label) => label.name.trim().toLocaleLowerCase('en-US') === result.name.trim().toLocaleLowerCase('en-US'));
          if (!matchedLabel) {
            this.logger.warn(JSON.stringify({ ...syncContext, outcome: 'skipped', reason: 'provider_label_not_found', channelId: syncChannelId }));
            return;
          }
          await this.evolutionLabels.apply(instanceName, phone.replace(/\D/g, ''), matchedLabel.id, true, credentials);
          await this.repository.setEvolutionTagProviderState(context.organizationId, conversationId, result.id, 'provider_accepted', matchedLabel.id);
          this.logger.log(JSON.stringify({ ...syncContext, outcome: 'completed', channelId: syncChannelId }));
        }, 3, 1_000);
      } catch (error: unknown) {
        this.logger.warn(JSON.stringify({ ...syncContext, outcome: 'failed', channelId: syncChannelId, ...safeErrorDiagnostics(error) }));
        try {
          await this.repository.setEvolutionTagProviderState(context.organizationId, conversationId, result.id, 'failed', null);
        } catch (stateError: unknown) {
          this.logger.error(JSON.stringify({ ...syncContext, outcome: 'failure_state_persist_failed', channelId: syncChannelId, ...safeErrorDiagnostics(stateError) }));
        }
      }
    }).catch((error: unknown) => {
      this.logger.error(JSON.stringify({ ...syncContext, outcome: 'target_lookup_failed', ...safeErrorDiagnostics(error) }));
    });
    return result;
  }
  async removeTag(request: ApiRequestDto, conversationId: string, tagId: string) {
    const context = await this.tenantAccess.require(request, 'assign', 'inbox');
    // Fetch sync target before removal — the tag row is gone after removeTag
    const target = await this.repository.getEvolutionTagSyncTarget(context.organizationId, conversationId, tagId, context.userId, context.isPlatformOrganizationContext);
    const result = await this.tagRepo.removeTag(new ConversationTagRemoveDto(context.organizationId, conversationId, tagId, context.userId, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'not_found') throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation was not found in the active organization.' });
    if (result === 'not_owner') throw new ForbiddenException({ code: 'CONVERSATION_OWNER_REQUIRED', message: 'Only the conversation owner can remove tags.' });
    // Sync removal to Evolution asynchronously — tag is already removed locally
    if (target?.provider === CHANNEL_PROVIDER.evolution && target.labelId && target.origin !== 'local' && target.phone && target.ciphertext && target.iv && target.authTag && target.channelId && target.instanceName) {
      // Destructure narrowed values before the async closure — TS loses narrowing inside async IIFEs
      const { channelId, instanceName, phone, ciphertext, iv, authTag, labelId } = target;
      const syncContext = { event: 'evolution_tag_remove_sync', organizationId: context.organizationId, conversationId, tagId, channelId, correlationId: request.correlationId };
      void (async () => {
        try {
          const credentials = await this.credentialResolver.resolve(context.organizationId, channelId, { ciphertext, iv, authTag });
          if (credentials.provider === CHANNEL_PROVIDER.evolution) {
            // Retry transient Evolution API failures with exponential backoff (1s, 2s, 4s)
            await retryWithBackoff(() => this.evolutionLabels.apply(instanceName, phone.replace(/\D/g, ''), labelId, false, credentials), 3, 1_000);
          }
        } catch (err) {
          this.logger.warn(JSON.stringify({ ...syncContext, outcome: 'failed', stage: 'provider_apply', ...safeErrorDiagnostics(err) }));
        }
      })();
    }
    return { success: true };
  }
}
