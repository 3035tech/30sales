import { Body, Controller, Delete, Get, Header, Headers, Param, Patch, Post, Query, Res, Sse, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import type { MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { z } from 'zod';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { assignConversationSchema, setConversationAutomationModeSchema, conversationStatusUpdateSchema, conversationTypingPresenceSchema, createConversationNoteSchema, createConversationTagSchema, listConversationsSchema, markConversationReadSchema, reconcileConversationContactSchema, sendConversationContactSchema, sendConversationMessageSchema, sendConversationMediaSchema, sendConversationLocationSchema, sendConversationPollSchema, sendConversationInteractiveSchema, setWhatsappContactBlockSchema, createConversationOpportunitySchema, createConversationFollowUpSchema, updateConversationContactDetailsSchema, startLeadConversationSchema, sendLeadFirstMessageSchema, listInboxReplySnippetsSchema, createInboxReplySnippetSchema, updateInboxReplySnippetSchema, editConversationMessageSchema, setConversationArchivedSchema, setConversationPinnedSchema, setConversationMutedSchema } from './inbox.dto';
import type { AssignConversationDto, ConversationStatusUpdateInputDto, CreateConversationNoteDto, CreateConversationTagDto, ListConversationsQueryDto, MarkConversationReadInputDto, ReconcileConversationContactInputDto, SendConversationContactDto, SendConversationMessageDto, SendConversationMediaDto, SendConversationLocationDto, SendConversationPollDto, SendConversationInteractiveDto, CreateConversationOpportunityInputDto, CreateConversationFollowUpInputDto, SetConversationAutomationModeInputDto, ConversationTypingPresenceInputDto, UpdateConversationContactDetailsInputDto, StartLeadConversationInputDto, SendLeadFirstMessageInputDto, CreateInboxReplySnippetInputDto, InboxReplySnippetDeletedDto, InboxReplySnippetDto, InboxReplySnippetsResultDto, ListInboxReplySnippetsQueryDto, UpdateInboxReplySnippetInputDto, EditConversationMessageDto, SetConversationArchivedInputDto, SetConversationPinnedInputDto, SetConversationMutedInputDto } from './inbox.dto';
import { InboxService } from './inbox.service';
import { OUTBOUND_MEDIA_LIMIT_BYTES, OUTBOUND_MEDIA_STICKER_LIMIT_BYTES } from './outbound-media.constants';
import type { IncomingMediaFile } from './outbound-media';
import { PLATFORM_ORGANIZATION_CONTEXT_HEADER } from '../auth/authorization.constants';

const conversationIdSchema = z.string().uuid();
const listMessagesSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(100), offset: z.coerce.number().int().min(0).default(0), search: z.string().trim().max(200).optional().default('') }).strict();
type ListMessagesQueryDto = z.infer<typeof listMessagesSchema>;
@Controller('api/v1/conversations')
export class InboxController {
  constructor(private readonly inboxService: InboxService) {}
  @Get()
  list(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listConversationsSchema)) query: ListConversationsQueryDto) { return this.inboxService.list(request, query); }
  @Get('unread-count')
  unreadCount(@ApiRequest() request: ApiRequestDto) { return this.inboxService.unreadCount(request); }
  @Post('start-from-lead')
  startFromLead(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(startLeadConversationSchema)) input: StartLeadConversationInputDto) { return this.inboxService.startFromLead(request, input); }
  @Post('send-lead-first-message')
  sendLeadFirstMessage(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(sendLeadFirstMessageSchema)) input: SendLeadFirstMessageInputDto) { return this.inboxService.sendLeadFirstMessage(request, input); }
  @Sse('events') events(@ApiRequest() request: ApiRequestDto, @Query('platformOrganizationId', new ZodValidationPipe(z.string().uuid().optional())) platformOrganizationId?: string): Promise<Observable<MessageEvent>> {
    const scopedRequest = platformOrganizationId ? new ApiRequestDto({ ...request.headers, [PLATFORM_ORGANIZATION_CONTEXT_HEADER]: platformOrganizationId }) : request;
    return this.inboxService.events(scopedRequest);
  }
  @Get('channels')
  channels(@ApiRequest() request: ApiRequestDto) { return this.inboxService.channels(request); }
  @Get('reply-snippets')
  replySnippets(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listInboxReplySnippetsSchema)) query: ListInboxReplySnippetsQueryDto): Promise<InboxReplySnippetsResultDto> { return this.inboxService.replySnippets(request, query.businessLineId); }
  @Post('reply-snippets')
  createReplySnippet(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createInboxReplySnippetSchema)) input: CreateInboxReplySnippetInputDto): Promise<InboxReplySnippetDto> { return this.inboxService.createReplySnippet(request, input); }
  @Patch('reply-snippets/:snippetId')
  updateReplySnippet(@ApiRequest() request: ApiRequestDto, @Param('snippetId', new ZodValidationPipe(z.string().uuid())) snippetId: string, @Body(new ZodValidationPipe(updateInboxReplySnippetSchema)) input: UpdateInboxReplySnippetInputDto): Promise<InboxReplySnippetDto> { return this.inboxService.updateReplySnippet(request, snippetId, input); }
  @Delete('reply-snippets/:snippetId')
  deleteReplySnippet(@ApiRequest() request: ApiRequestDto, @Param('snippetId', new ZodValidationPipe(z.string().uuid())) snippetId: string): Promise<InboxReplySnippetDeletedDto> { return this.inboxService.deleteReplySnippet(request, snippetId); }
  @Get('assignees')
  assignees(@ApiRequest() request: ApiRequestDto) { return this.inboxService.assignees(request); }
  @Get(':id/follow-up-assignees')
  followUpAssignees(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string) { return this.inboxService.followUpAssignees(request, conversationId); }
  @Get('tags')
  tags(@ApiRequest() request: ApiRequestDto) { return this.inboxService.tags(request); }
  @Get('link-preview')
  getLinkPreview(@ApiRequest() request: ApiRequestDto, @Query('url') rawUrl: string) { return this.inboxService.getLinkPreview(request, rawUrl ?? ''); }
  @Get(':id/avatar')
  async profilePicture(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Headers('if-none-match') ifNoneMatch: string | undefined, @Res({ passthrough: true }) response: Response): Promise<StreamableFile | undefined> {
    const picture = await this.inboxService.profilePicture(request, conversationId, ifNoneMatch);
    response.vary('Cookie');
    if (!picture) { response.setHeader('Cache-Control', 'private, max-age=86400, must-revalidate'); response.status(204); return undefined; }
    response.setHeader('Cache-Control', 'private, max-age=2592000, must-revalidate');
    if ('notModified' in picture) {
      response.setHeader('ETag', picture.etag);
      response.status(304);
      return undefined;
    }
    if (picture.etag) response.setHeader('ETag', picture.etag);
    return new StreamableFile(picture.stream, { type: picture.mimeType, disposition: 'inline' });
  }
  @Get(':id/messages')
  messages(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Query(new ZodValidationPipe(listMessagesSchema)) query: ListMessagesQueryDto) { return this.inboxService.messages(request, conversationId, query); }
  @Get(':id/group-participants')
  groupParticipants(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string) { return this.inboxService.groupParticipants(request, conversationId); }
  @Post(':id/read')
  markRead(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(markConversationReadSchema)) input: MarkConversationReadInputDto) { return this.inboxService.markRead(request, conversationId, input); }
  @Post(':id/claim')
  claim(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string) { return this.inboxService.claim(request, conversationId); }
  @Post(':id/release')
  release(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string) { return this.inboxService.release(request, conversationId); }
  @Patch(':id/owner')
  assign(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(assignConversationSchema)) input: AssignConversationDto) { return this.inboxService.assign(request, conversationId, input); }
  @Patch(':id/contact-details')
  updateContactDetails(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(updateConversationContactDetailsSchema)) input: UpdateConversationContactDetailsInputDto) { return this.inboxService.updateContactDetails(request, conversationId, input); }
  @Post(':id/automation')
  setAutomation(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(setConversationAutomationModeSchema)) input: SetConversationAutomationModeInputDto) { return this.inboxService.setAutomationMode(request, conversationId, input.mode); }
  @Patch(':id/status')
  setStatus(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(conversationStatusUpdateSchema)) input: ConversationStatusUpdateInputDto) { return this.inboxService.setStatus(request, conversationId, input); }
  @Post(':id/reply-assessment/restore-waiting')
  restoreReplyAssessment(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string) { return this.inboxService.restoreReplyAssessment(request, conversationId); }
  @Patch(':id/contact')
  reconcileContact(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(reconcileConversationContactSchema)) input: ReconcileConversationContactInputDto) { return this.inboxService.reconcileContact(request, conversationId, input); }
  @Post(':id/opportunity')
  createOpportunity(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(createConversationOpportunitySchema)) input: CreateConversationOpportunityInputDto) { return this.inboxService.createOpportunityFromConversation(request, conversationId, input); }
  @Post(':id/follow-up')
  createFollowUp(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(createConversationFollowUpSchema)) input: CreateConversationFollowUpInputDto) { return this.inboxService.createFollowUpTask(request, conversationId, input); }
  @Post(':id/messages')
  sendMessage(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationMessageSchema)) input: SendConversationMessageDto) { return this.inboxService.sendMessage(request, conversationId, input); }
  @Post(':id/presence')
  setTypingPresence(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(conversationTypingPresenceSchema)) input: ConversationTypingPresenceInputDto) { return this.inboxService.setTypingPresence(request, conversationId, input); }
  @Post(':id/whatsapp-block')
  setWhatsappContactBlocked(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(setWhatsappContactBlockSchema)) input: { blocked: boolean }) { return this.inboxService.setWhatsappContactBlocked(request, conversationId, input.blocked); }
  @Patch(':id/archive')
  setArchived(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(setConversationArchivedSchema)) input: SetConversationArchivedInputDto) { return this.inboxService.setArchived(request, conversationId, input.archived); }
  @Patch(':id/pin')
  setPinned(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(setConversationPinnedSchema)) input: SetConversationPinnedInputDto) { return this.inboxService.setPinned(request, conversationId, input.pinned); }
  @Patch(':id/mute')
  setMuted(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(setConversationMutedSchema)) input: SetConversationMutedInputDto) { return this.inboxService.setMuted(request, conversationId, input.muted); }
  @Post(':id/messages/:messageId/retry')
  retryMessage(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Param('messageId', new ZodValidationPipe(conversationIdSchema)) messageId: string) { return this.inboxService.retryMessage(request, conversationId, messageId); }
  @Patch(':id/messages/:messageId')
  editMessage(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Param('messageId', new ZodValidationPipe(conversationIdSchema)) messageId: string, @Body(new ZodValidationPipe(editConversationMessageSchema)) input: EditConversationMessageDto) { return this.inboxService.editMessage(request, conversationId, messageId, input.bodyText); }

  @Delete(':id/messages/:messageId/delete-for-everyone')
  deleteMessageForEveryone(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Param('messageId', new ZodValidationPipe(conversationIdSchema)) messageId: string) { return this.inboxService.deleteMessageForEveryone(request, conversationId, messageId); }
  @Delete(':id/messages/:messageId')
  hideMessage(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Param('messageId', new ZodValidationPipe(conversationIdSchema)) messageId: string) { return this.inboxService.hideMessage(request, conversationId, messageId); }
  @Post(':id/messages/media')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: OUTBOUND_MEDIA_LIMIT_BYTES, files: 1, fields: 2, parts: 3 } }))
  sendMedia(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationMediaSchema)) input: SendConversationMediaDto, @UploadedFile() file: IncomingMediaFile | undefined) { return this.inboxService.sendMediaMessage(request, conversationId, input, file); }
  @Post(':id/messages/contact')
  sendContact(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationContactSchema)) input: SendConversationContactDto) { return this.inboxService.sendContactMessage(request, conversationId, input); }
  @Post(':id/messages/location')
  sendLocation(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationLocationSchema)) input: SendConversationLocationDto) { return this.inboxService.sendLocationMessage(request, conversationId, input); }
  @Post(':id/messages/poll')
  sendPoll(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationPollSchema)) input: SendConversationPollDto) { return this.inboxService.sendPollMessage(request, conversationId, input); }
  @Post(':id/messages/interactive')
  sendInteractive(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(sendConversationInteractiveSchema)) input: SendConversationInteractiveDto) { return this.inboxService.sendInteractiveMessage(request, conversationId, input); }
  @Post(':id/messages/sticker')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: OUTBOUND_MEDIA_STICKER_LIMIT_BYTES, files: 1, fields: 2, parts: 3 } }))
  sendSticker(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @UploadedFile() file: IncomingMediaFile | undefined) { return this.inboxService.sendStickerMessage(request, conversationId, file); }
  @Post(':id/notes')
  addNote(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(createConversationNoteSchema)) input: CreateConversationNoteDto) { return this.inboxService.addNote(request, conversationId, input); }
  @Post(':id/tags')
  addTag(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Body(new ZodValidationPipe(createConversationTagSchema)) input: CreateConversationTagDto) { return this.inboxService.addTag(request, conversationId, input); }
  @Delete(':id/tags/:tagId')
  removeTag(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(conversationIdSchema)) conversationId: string, @Param('tagId', new ZodValidationPipe(conversationIdSchema)) tagId: string) { return this.inboxService.removeTag(request, conversationId, tagId); }
}
