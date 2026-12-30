import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { assignOpportunityOwnerSchema, createOpportunitySchema, createPipelineSchema, createPipelineStageSchema, generateProposalSchema, listOpportunitiesSchema, proposalInputSchema, reorderPipelineStagesSchema, transitionOpportunitySchema, updateOpportunityNextActionSchema, updatePipelineSchema, updatePipelineStageSchema } from './opportunities.dto';
import type { AssignOpportunityOwnerDto, CreateOpportunityDto, CreatePipelineDto, CreatePipelineStageDto, GenerateProposalDto, ListOpportunitiesQueryDto, ProposalInputDto, ReorderPipelineStagesDto, TransitionOpportunityDto, UpdateOpportunityNextActionInputDto, UpdatePipelineDto, UpdatePipelineStageDto } from './opportunities.dto';
import { OpportunitiesService } from './opportunities.service';
import { createActivitySchema } from './activities.dto';
import type { CreateActivityDto } from './activities.dto';
import type { IncomingMediaFile } from '../inbox/outbound-media';

const opportunityIdSchema = z.string().uuid();
const pipelineStageKeySchema = z.string().min(1).max(64);
const pipelineQuerySchema = z.object({ pipelineId: z.string().uuid().optional() }).strict();
@Controller('api/v1/opportunities')
export class OpportunitiesController {
  constructor(private readonly opportunitiesService: OpportunitiesService) {}
  @Get('pipelines')
  pipelines(@ApiRequest() request: ApiRequestDto) { return this.opportunitiesService.pipelines(request); }
  @Post('pipelines')
  createPipeline(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createPipelineSchema)) dto: CreatePipelineDto) { return this.opportunitiesService.createPipeline(request, dto); }
  @Patch('pipelines/:id')
  updatePipeline(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) pipelineId: string, @Body(new ZodValidationPipe(updatePipelineSchema)) dto: UpdatePipelineDto) { return this.opportunitiesService.updatePipeline(request, pipelineId, dto); }
  @Patch('pipelines/:id/default')
  setDefaultPipeline(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) pipelineId: string) { return this.opportunitiesService.setDefaultPipeline(request, pipelineId); }
  @Delete('pipelines/:id')
  archivePipeline(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(z.string().uuid())) pipelineId: string) { return this.opportunitiesService.archivePipeline(request, pipelineId); }
  @Get('pipeline-stages')
  pipelineStages(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(pipelineQuerySchema)) query: { pipelineId?: string }) { return this.opportunitiesService.pipelineStages(request, query.pipelineId); }
  @Post('pipeline-stages')
  createPipelineStage(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createPipelineStageSchema)) dto: CreatePipelineStageDto) { return this.opportunitiesService.createPipelineStage(request, dto); }
  @Patch('pipeline-stages/order')
  reorderPipelineStages(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(reorderPipelineStagesSchema)) dto: ReorderPipelineStagesDto) { return this.opportunitiesService.reorderPipelineStages(request, dto); }
  @Patch('pipeline-stages/:key')
  updatePipelineStage(@ApiRequest() request: ApiRequestDto, @Param('key', new ZodValidationPipe(pipelineStageKeySchema)) key: string, @Body(new ZodValidationPipe(updatePipelineStageSchema)) dto: UpdatePipelineStageDto) { return this.opportunitiesService.updatePipelineStage(request, key, dto); }
  @Delete('pipeline-stages/:key')
  archivePipelineStage(@ApiRequest() request: ApiRequestDto, @Param('key', new ZodValidationPipe(pipelineStageKeySchema)) key: string, @Query(new ZodValidationPipe(pipelineQuerySchema)) query: { pipelineId?: string }) { return this.opportunitiesService.archivePipelineStage(request, key, query.pipelineId); }
  @Get('summary')
  summary(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listOpportunitiesSchema)) query: ListOpportunitiesQueryDto) {
    return this.opportunitiesService.summary(request, query);
  }
  @Post()
  create(@ApiRequest() request: ApiRequestDto, @Body(new ZodValidationPipe(createOpportunitySchema)) dto: CreateOpportunityDto) {
    return this.opportunitiesService.create(request, dto);
  }
  @Get('page')
  page(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listOpportunitiesSchema)) query: ListOpportunitiesQueryDto) {
    return this.opportunitiesService.page(request, query);
  }
  @Get()
  list(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(listOpportunitiesSchema)) query: ListOpportunitiesQueryDto) {
    return this.opportunitiesService.list(request, query);
  }
  @Get('assignees')
  assignees(@ApiRequest() request: ApiRequestDto) { return this.opportunitiesService.listAssignees(request); }
  @Patch(':id/owner')
  assignOwner(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(assignOpportunityOwnerSchema)) dto: AssignOpportunityOwnerDto) {
    return this.opportunitiesService.assignOwner(request, opportunityId, dto);
  }
  @Get(':id/history')
  history(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.history(request, opportunityId);
  }
  @Get(':id/timeline-tasks')
  timelineTasks(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.timelineTasks(request, opportunityId);
  }
  @Get(':id/conversation-contexts')
  conversationContexts(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.conversationContexts(request, opportunityId);
  }
  @Get(':id/inbox-conversations')
  inboxConversations(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.inboxConversations(request, opportunityId);
  }
  @Get(':id/handoffs')
  handoffs(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.handoffs(request, opportunityId);
  }
  @Get(':id/commitments')
  commitments(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.commitments(request, opportunityId);
  }
  @Get(':id/activities')
  activities(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) {
    return this.opportunitiesService.activities(request, opportunityId);
  }
  @Get(':id/proposals')
  proposals(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) { return this.opportunitiesService.proposals(request, opportunityId); }
  @Get(':id/attachments')
  opportunityAttachments(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) { return this.opportunitiesService.opportunityAttachments(request, opportunityId); }
  @Post(':id/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 0, parts: 1 } }))
  addOpportunityAttachment(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @UploadedFile() file: IncomingMediaFile | undefined) { return this.opportunitiesService.addOpportunityAttachment(request, opportunityId, file); }
  @Delete(':id/attachments/:attachmentId')
  deleteOpportunityAttachment(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Param('attachmentId', new ZodValidationPipe(opportunityIdSchema)) attachmentId: string) { return this.opportunitiesService.deleteOpportunityAttachment(request, opportunityId, attachmentId); }
  @Get(':id/attachments/:attachmentId/content')
  async downloadOpportunityAttachment(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Param('attachmentId', new ZodValidationPipe(opportunityIdSchema)) attachmentId: string) {
    const result = await this.opportunitiesService.downloadOpportunityAttachment(request, opportunityId, attachmentId);
    return new StreamableFile(result.stream, { type: result.mimeType, disposition: `attachment; filename*=UTF-8''${encodeURIComponent(result.fileName)}` });
  }
  @Get(':id/proposals/template')
  proposalTemplate(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string) { return this.opportunitiesService.proposalTemplate(request, opportunityId); }
  @Post(':id/proposals')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 16 * 1024 * 1024, files: 1, fields: 4, parts: 5 } }))
  recordProposal(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(proposalInputSchema)) input: ProposalInputDto, @UploadedFile() file: IncomingMediaFile | undefined) { return this.opportunitiesService.recordProposal(request, opportunityId, input, file); }
  @Post(':id/proposals/generate')
  generateProposal(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(generateProposalSchema)) input: GenerateProposalDto) { return this.opportunitiesService.generateProposal(request, opportunityId, input); }
  @Post(':id/proposals/preview')
  @Header('Cache-Control', 'no-store')
  async previewProposal(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(generateProposalSchema)) input: GenerateProposalDto): Promise<StreamableFile> {
    const pdf = await this.opportunitiesService.previewProposal(request, opportunityId, input);
    return new StreamableFile(pdf, { type: 'application/pdf', disposition: 'inline' });
  }
  @Patch(':id/proposals/:proposalId/mark-sent')
  markProposalSent(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Param('proposalId', new ZodValidationPipe(opportunityIdSchema)) proposalId: string) { return this.opportunitiesService.markProposalSent(request, opportunityId, proposalId); }
  @Get(':id/proposals/:proposalId/content')
  async downloadProposal(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Param('proposalId', new ZodValidationPipe(opportunityIdSchema)) proposalId: string): Promise<StreamableFile> {
    const file = await this.opportunitiesService.downloadProposal(request, opportunityId, proposalId);
    const safeName = file.fileName.replace(/[\\/\r\n"\u0000-\u001f]/g, '_').slice(0, 160) || 'proposal.pdf';
    return new StreamableFile(file.stream, { type: file.mimeType, disposition: `attachment; filename="${safeName.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(safeName)}` });
  }
  @Post(':id/activities')
  createActivity(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(createActivitySchema)) dto: CreateActivityDto) {
    return this.opportunitiesService.createActivity(request, opportunityId, dto);
  }
  @Delete(':id/activities/:activityId')
  deleteActivity(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Param('activityId', new ZodValidationPipe(opportunityIdSchema)) activityId: string) {
    return this.opportunitiesService.deleteActivity(request, opportunityId, activityId);
  }
  @Patch(':id/stage')
  transition(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(transitionOpportunitySchema)) dto: TransitionOpportunityDto) {
    return this.opportunitiesService.transition(request, opportunityId, dto);
  }
  @Patch(':id/next-action')
  updateNextAction(@ApiRequest() request: ApiRequestDto, @Param('id', new ZodValidationPipe(opportunityIdSchema)) opportunityId: string, @Body(new ZodValidationPipe(updateOpportunityNextActionSchema)) dto: UpdateOpportunityNextActionInputDto) {
    return this.opportunitiesService.updateNextAction(request, opportunityId, dto);
  }
}
