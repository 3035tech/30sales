import { Injectable } from '@nestjs/common';
import { type InboxTransaction } from './inbox.repository.helpers';
import { ChannelRecordDto } from '../channels/channels.dto';
import { ConversationAssignDto, ConversationAssigneeDto, ConversationAutomationUpdateDto, ConversationContactReconcileDto, ConversationContactReconcileResultDto, ConversationContactDetailsUpdateDto, ConversationControlDto, ConversationControlResultDto, ConversationFollowUpCreateDto, ConversationOpportunityCreateDto, ConversationPageDto, ConversationRepositoryListDto, ConversationReplyAssessmentRestoreDto, ConversationStatusUpdateDto, StartLeadConversationRepositoryDto, StartedLeadConversationDto } from './inbox.dto';
import { InboxConversationAccessRepository } from './inbox-conversation-access.repository';
import { InboxConversationListRepository } from './inbox-conversation-list.repository';
import { InboxConversationControlRepository } from './inbox-conversation-control.repository';
import { InboxConversationContactRepository } from './inbox-conversation-contact.repository';
import { InboxConversationTagSyncRepository } from './inbox-conversation-tag-sync.repository';
import { InboxConversationMediaRepository } from './inbox-conversation-media.repository';
import { InboxConversationGroupRepository } from './inbox-conversation-group.repository';

@Injectable()
export class InboxConversationRepository {
  constructor(
    private readonly accessRepo: InboxConversationAccessRepository,
    private readonly listRepo: InboxConversationListRepository,
    private readonly controlRepo: InboxConversationControlRepository,
    private readonly contactRepo: InboxConversationContactRepository,
    private readonly tagSyncRepo: InboxConversationTagSyncRepository,
    private readonly mediaRepo: InboxConversationMediaRepository,
    private readonly groupRepo: InboxConversationGroupRepository,
  ) {}

  // --- Access ---
  canAccessConversationLine(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<boolean> {
    return this.accessRepo.canAccessConversationLine(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  listUsersWithConversationAccess(organizationId: string, conversationId: string, userIds: string[]): Promise<Set<string>> {
    return this.accessRepo.listUsersWithConversationAccess(organizationId, conversationId, userIds);
  }

  canAccessConversationLineInTransaction(transaction: InboxTransaction, organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<boolean> {
    return this.accessRepo.canAccessConversationLineInTransaction(transaction, organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  // --- List ---
  list(input: ConversationRepositoryListDto): Promise<ConversationPageDto> {
    return this.listRepo.list(input);
  }

  countUnread(organizationId: string, userId: string, canManageAll: boolean): Promise<number> {
    return this.listRepo.countUnread(organizationId, userId, canManageAll);
  }

  accessibleBusinessLineIds(organizationId: string, userId: string): Promise<string[]> {
    return this.listRepo.accessibleBusinessLineIds(organizationId, userId);
  }

  listChannels(organizationId: string, userId: string, canManageAll: boolean): Promise<ChannelRecordDto[]> {
    return this.listRepo.listChannels(organizationId, userId, canManageAll);
  }

  listAssignees(organizationId: string): Promise<ConversationAssigneeDto[]> {
    return this.listRepo.listAssignees(organizationId);
  }
  listFollowUpAssignees(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false): Promise<ConversationAssigneeDto[] | null> {
    return this.listRepo.listFollowUpAssignees(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  // --- Control ---
  claim(input: ConversationControlDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return this.controlRepo.claim(input);
  }

  release(input: ConversationControlDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return this.controlRepo.release(input);
  }

  assign(input: ConversationAssignDto): Promise<ConversationControlResultDto | 'owned' | 'not_found' | 'invalid_assignee'> {
    return this.controlRepo.assign(input);
  }

  setAutomationMode(input: ConversationAutomationUpdateDto): Promise<ConversationControlResultDto | 'owned' | 'not_found'> {
    return this.controlRepo.setAutomationMode(input);
  }

  setStatus(input: ConversationStatusUpdateDto): Promise<{ id: string; status: 'open' | 'resolved' } | 'not_owner' | 'not_found'> {
    return this.controlRepo.setStatus(input);
  }

  restoreReplyAssessment(input: ConversationReplyAssessmentRestoreDto): Promise<{ id: string; outcome: 'needs_reply' } | 'not_owner' | 'not_found' | 'not_restorable'> {
    return this.controlRepo.restoreReplyAssessment(input);
  }

  // --- Contact ---
  getContactBlockTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.contactRepo.getContactBlockTarget(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  saveContactBlockState(input: { organizationId: string; conversationId: string; actorUserId: string; correlationId: string | null; blocked: boolean }): Promise<boolean> {
    return this.contactRepo.saveContactBlockState(input);
  }

  setConversationArchived(input: { organizationId: string; conversationId: string; userId: string; archived: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    return this.contactRepo.setConversationArchived(input);
  }

  setConversationPinned(input: { organizationId: string; conversationId: string; userId: string; pinned: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    return this.contactRepo.setConversationPinned(input);
  }

  setConversationMuted(input: { organizationId: string; conversationId: string; userId: string; muted: boolean; isPlatformOrganizationContext?: boolean }): Promise<boolean> {
    return this.contactRepo.setConversationMuted(input);
  }

  reconcileContact(input: ConversationContactReconcileDto): Promise<ConversationContactReconcileResultDto | 'not_found' | 'missing_contact' | 'invalid_phone' | 'contact_shared_across_lines' | 'changed_concurrently'> {
    return this.contactRepo.reconcileContact(input);
  }

  updateContactDetails(input: ConversationContactDetailsUpdateDto): Promise<{ conversationId: string; name: string; email: string | null } | 'not_found' | 'missing_contact' | { outcome: 'contact_shared_across_lines'; businessLineNames: string[] }> {
    return this.contactRepo.updateContactDetails(input);
  }

  // --- Tag Sync ---
  getEvolutionTagSyncTarget(organizationId: string, conversationId: string, tagId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.tagSyncRepo.getEvolutionTagSyncTarget(organizationId, conversationId, tagId, userId, isPlatformOrganizationContext);
  }

  getFailedAddTagSyncs(limit?: number) {
    return this.tagSyncRepo.getFailedAddTagSyncs(limit);
  }

  setEvolutionTagProviderState(organizationId: string, conversationId: string, tagId: string, state: 'provider_accepted' | 'failed', providerLabelId: string | null): Promise<void> {
    return this.tagSyncRepo.setEvolutionTagProviderState(organizationId, conversationId, tagId, state, providerLabelId);
  }

  syncEvolutionLabelAssociation(input: { organizationId: string; channelId: string; externalConversationId: string; labelId: string; labelName: string; color: string; action: 'add' | 'remove' }): Promise<boolean> {
    return this.tagSyncRepo.syncEvolutionLabelAssociation(input);
  }

  // --- Media ---
  getProfilePictureTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.mediaRepo.getProfilePictureTarget(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  saveProfilePicture(organizationId: string, personId: string, storageKey: string | null, mimeType: string | null, fetchedAt: Date): Promise<void> {
    return this.mediaRepo.saveProfilePicture(organizationId, personId, storageKey, mimeType, fetchedAt);
  }

  getGroupProfilePictureTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.mediaRepo.getGroupProfilePictureTarget(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  saveGroupProfilePicture(organizationId: string, channelId: string, groupJid: string, storageKey: string | null, mimeType: string | null, fetchedAt: Date): Promise<void> {
    return this.mediaRepo.saveGroupProfilePicture(organizationId, channelId, groupJid, storageKey, mimeType, fetchedAt);
  }

  // --- Group ---
  getGroupParticipantsTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.groupRepo.getGroupParticipantsTarget(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  getTypingPresenceTarget(organizationId: string, conversationId: string, userId: string, isPlatformOrganizationContext = false) {
    return this.groupRepo.getTypingPresenceTarget(organizationId, conversationId, userId, isPlatformOrganizationContext);
  }

  syncGroupParticipantsSnapshot(input: { organizationId: string; conversationId: string; provider: string; participants: Array<{ id: string; phone: string | null; name: string | null; isAdmin: boolean }> }) {
    return this.groupRepo.syncGroupParticipantsSnapshot(input);
  }

  listStoredGroupParticipants(organizationId: string, conversationId: string, provider: string) {
    return this.groupRepo.listStoredGroupParticipants(organizationId, conversationId, provider);
  }

  startFromLead(input: StartLeadConversationRepositoryDto): Promise<StartedLeadConversationDto | { readonly code: 'conversation_owned'; readonly ownerName: string | null } | 'not_found' | 'not_ready' | 'outreach_permission_required' | 'outreach_blocked' | 'channel_unavailable' | 'recipient_landline' | 'forbidden'> {
    return this.groupRepo.startFromLead(input);
  }

  createConversationFollowUp(input: ConversationFollowUpCreateDto): Promise<{ taskId: string; leadId: string; created: boolean } | 'not_found' | 'lead_unavailable' | 'lead_selection_required' | 'assignee_unavailable'> {
    return this.groupRepo.createConversationFollowUp(input);
  }

  createOpportunityFromConversation(input: ConversationOpportunityCreateDto): Promise<{ opportunityId: string | null; taskId: string; leadId: string; leadCreated: boolean; created: boolean } | 'not_found' | 'not_owner' | 'lead_unavailable' | 'lead_selection_required' | 'conversation_linked_elsewhere' | 'business_line_pipeline_unavailable'> {
    return this.groupRepo.createOpportunityFromConversation(input);
  }

  isAssistantEnabled(organizationId: string, conversationId: string): Promise<boolean> {
    return this.groupRepo.isAssistantEnabled(organizationId, conversationId);
  }
}
