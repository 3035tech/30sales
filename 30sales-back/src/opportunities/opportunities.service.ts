import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException, BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import { AssignOpportunityOwnerDto, CreatePipelineDto, CreatePipelineStageDto, ListOpportunitiesQueryDto, OpportunityAssigneeDto, OpportunityAttachmentDto, OpportunityConversationContextsQueryDto, OpportunityCommitmentsQueryDto, type OpportunityCommitmentDto, type OpportunityConversationContextDto, OpportunityHandoffDto, OpportunityHistoryRecordDto, OpportunityPageDto, OpportunityPipelineSummaryDto, OpportunityRecordDto, OpportunityRepositoryAssignOwnerDto, OpportunityRepositoryHistoryDto, OpportunityRepositoryListDto, OpportunityRepositoryTransitionDto, PipelineRepositoryArchiveDto, PipelineRepositoryCreateDto, PipelineRepositoryUpdateDto, PipelineStageRepositoryArchiveDto, PipelineStageRepositoryCreateDto, PipelineStageRepositoryReorderDto, PipelineStageRepositoryUpdateDto, PipelineStagesDto, PipelinesDto, ReorderPipelineStagesDto, TransitionOpportunityDto, UpdatePipelineDto, UpdatePipelineStageDto, type GenerateProposalDto, type CreateOpportunityDto } from './opportunities.dto';
import { OpportunitiesRepository } from './opportunities.repository';
import { ActivityRecordDto, ActivityRepositoryCreateDto, ActivityRepositoryDeleteDto, ActivityRepositoryListDto, CreateActivityDto } from './activities.dto';
import { OpportunityActivitiesRepository } from './activities.repository';
import { PipelineStagesRepository } from './pipeline-stages.repository';
import { PipelinesRepository } from './pipelines.repository';
import { hasOrganizationRole, ORGANIZATION_CLOSER_ROLES, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { MEDIA_STORAGE, type MediaStorage } from '../attachments/media-storage';
import type { IncomingMediaFile } from '../inbox/outbound-media';
import type { OpportunityProposalDto, ProposalInputDto } from './opportunities.dto';
import { OpportunityNextActionUpdateRepositoryDto, type OpportunityProposalTemplateDto } from './opportunities.dto';
import type { UpdateOpportunityNextActionInputDto } from './opportunities.dto';
import { renderProposalPdf } from './proposal-pdf';
import type { JsonValue } from '../db/schema';
const PROPOSAL_FILE_MAX_BYTES = 16 * 1024 * 1024;
const OPPORTUNITY_ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;
const OPPORTUNITY_ATTACHMENT_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
const PDF_MIME_TYPE = 'application/pdf';
const PROPOSAL_LOGO_MAX_BYTES = 2 * 1024 * 1024;
function toJsonValue(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, toJsonValue(item)]));
  throw new Error('Proposal snapshot contains a non-JSON value.');
}
@Injectable()
export class OpportunitiesService {
  private readonly logger = new Logger(OpportunitiesService.name);
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: OpportunitiesRepository, private readonly activitiesRepository: OpportunityActivitiesRepository, private readonly pipelineStagesRepository: PipelineStagesRepository, private readonly pipelinesRepository: PipelinesRepository, @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage) {}
  async proposalTemplate(request: ApiRequestDto, opportunityId: string): Promise<OpportunityProposalTemplateDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const result = await this.repository.proposalTemplate({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES) });
    if (!result) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    return result;
  }
  async proposals(request: ApiRequestDto, opportunityId: string): Promise<OpportunityProposalDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const rows = await this.repository.listProposals({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES) });
    if (!rows) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    return rows;
  }
  async recordProposal(request: ApiRequestDto, opportunityId: string, values: ProposalInputDto, file: IncomingMediaFile | undefined): Promise<OpportunityProposalDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only opportunity owners and sales managers can record proposals.' });
    if (!file || file.size === 0 || file.buffer.byteLength === 0) throw new BadRequestException({ code: 'PROPOSAL_FILE_REQUIRED', message: 'Choose a PDF proposal before saving.' });
    if (file.size > PROPOSAL_FILE_MAX_BYTES || file.buffer.byteLength > PROPOSAL_FILE_MAX_BYTES) throw new PayloadTooLargeException({ code: 'PROPOSAL_FILE_TOO_LARGE', message: 'The proposal exceeds the 16 MiB limit.' });
    if (file.mimetype.toLowerCase().split(';', 1)[0]?.trim() !== PDF_MIME_TYPE || file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw new BadRequestException({ code: 'PROPOSAL_FILE_INVALID', message: 'Only valid PDF proposals are accepted.' });
    const id = randomUUID();
    let storageKey: string;
    try { storageKey = await this.storage.put(context.organizationId, id, file.buffer, PDF_MIME_TYPE); }
    catch { throw new ServiceUnavailableException({ code: 'PROPOSAL_STORAGE_FAILED', message: 'The proposal could not be stored.' }); }
    const fileName = file.originalname.replace(/[\\/\r\n"\u0000-\u001f]/g, '_').slice(0, 160) || 'proposal.pdf';
    try {
      const proposal = await this.repository.createProposal({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), values, fileName, mimeType: PDF_MIME_TYPE, fileSize: file.buffer.byteLength, storageKey, correlationId: request.correlationId ?? undefined });
      if (!proposal) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found, is not assigned to you, or is outside your active business line.' });
      return proposal;
    } catch (error) {
      await this.storage.remove(storageKey).catch(() => undefined);
      throw error;
    }
  }
  async generateProposal(request: ApiRequestDto, opportunityId: string, values: GenerateProposalDto): Promise<OpportunityProposalDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only opportunity owners and sales managers can generate proposals.' });
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const proposalContext = await this.repository.proposalGenerationContext({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll });
    if (!proposalContext) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    const template = await this.repository.proposalTemplate({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll });
    if (!template || template.version !== (values.templateVersion ?? null)) throw new ConflictException({ code: 'PROPOSAL_TEMPLATE_UPDATED', message: 'The published proposal template changed. Reload it before continuing.' });
    const inputValues = { amount: values.amount, currency: values.currency, billingTerm: values.billingTerm };
    let pdf: Buffer;
    try { pdf = await renderProposalPdf(proposalContext, values, await this.proposalLogoBuffer(proposalContext.logoStorageKey)); }
    catch { throw new ServiceUnavailableException({ code: 'PROPOSAL_RENDER_FAILED', message: 'The proposal PDF could not be generated.' }); }
    if (pdf.byteLength === 0 || pdf.byteLength > PROPOSAL_FILE_MAX_BYTES) throw new PayloadTooLargeException({ code: 'PROPOSAL_FILE_TOO_LARGE', message: 'The generated proposal exceeds the 16 MiB limit.' });
    const id = randomUUID();
    let storageKey: string;
    try { storageKey = await this.storage.put(context.organizationId, id, pdf, PDF_MIME_TYPE); }
    catch { throw new ServiceUnavailableException({ code: 'PROPOSAL_STORAGE_FAILED', message: 'The proposal could not be stored.' }); }
    const fileName = `proposal-${id}.pdf`;
    const contentSnapshot: JsonValue = { version: 1, templateKey: values.templateVersion ? 'business-line' : 'standard', templateVersion: values.templateVersion ?? null, document: toJsonValue(values.document), generatedAt: new Date().toISOString(), locale: values.locale, amount: values.amount, currency: values.currency, billingTerm: values.billingTerm, context: toJsonValue(proposalContext), sha256: createHash('sha256').update(pdf).digest('hex') };
    try {
      const proposal = await this.repository.createGeneratedProposal({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll, values: inputValues, fileName, mimeType: PDF_MIME_TYPE, fileSize: pdf.byteLength, storageKey, contentSnapshot, correlationId: request.correlationId ?? undefined });
      if (!proposal) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found, is not assigned to you, or is outside your active business line.' });
      return proposal;
    } catch (error) { await this.storage.remove(storageKey).catch(() => undefined); throw error; }
  }
  async previewProposal(request: ApiRequestDto, opportunityId: string, values: GenerateProposalDto): Promise<Buffer> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only opportunity owners and sales managers can preview proposals.' });
    const proposalContext = await this.repository.proposalGenerationContext({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) });
    if (!proposalContext) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    const template = await this.repository.proposalTemplate({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) });
    if (!template || template.version !== (values.templateVersion ?? null)) throw new ConflictException({ code: 'PROPOSAL_TEMPLATE_UPDATED', message: 'The published proposal template changed. Reload it before continuing.' });
    try {
      const pdf = await renderProposalPdf(proposalContext, values, await this.proposalLogoBuffer(proposalContext.logoStorageKey));
      if (pdf.byteLength === 0 || pdf.byteLength > PROPOSAL_FILE_MAX_BYTES) throw new PayloadTooLargeException({ code: 'PROPOSAL_FILE_TOO_LARGE', message: 'The generated proposal exceeds the 16 MiB limit.' });
      return pdf;
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw error;
      throw new ServiceUnavailableException({ code: 'PROPOSAL_RENDER_FAILED', message: 'The proposal preview could not be generated.' });
    }
  }
  private async proposalLogoBuffer(storageKey: string | null): Promise<Buffer | undefined> {
    if (!storageKey) return undefined;
    try {
      const stream = await this.storage.read(storageKey);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.byteLength;
        if (size > PROPOSAL_LOGO_MAX_BYTES) throw new Error('Logo exceeds limit');
        chunks.push(buffer);
      }
      return Buffer.concat(chunks);
    } catch { throw new ServiceUnavailableException({ code: 'BUSINESS_LINE_LOGO_UNAVAILABLE', message: 'The business line logo is temporarily unavailable.' }); }
  }
  async markProposalSent(request: ApiRequestDto, opportunityId: string, proposalId: string): Promise<OpportunityProposalDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const result = await this.repository.markProposalSent({ organizationId: context.organizationId, opportunityId, proposalId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), correlationId: request.correlationId ?? undefined });
    if (result === 'already_sent') throw new ConflictException({ code: 'OPPORTUNITY_PROPOSAL_ALREADY_SENT', message: 'This proposal version has already been marked as sent.' });
    if (!result) throw new NotFoundException({ code: 'OPPORTUNITY_PROPOSAL_NOT_FOUND', message: 'Proposal was not found in the active business line.' });
    return result;
  }
  async downloadProposal(request: ApiRequestDto, opportunityId: string, proposalId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const proposal = await this.repository.proposalContent({ organizationId: context.organizationId, opportunityId, proposalId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), correlationId: request.correlationId ?? undefined });
    if (!proposal) throw new NotFoundException({ code: 'OPPORTUNITY_PROPOSAL_NOT_FOUND', message: 'Proposal was not found in the active business line.' });
    try { if (!await this.storage.exists(proposal.storageKey)) throw new Error('Missing proposal'); return { stream: await this.storage.read(proposal.storageKey), fileName: proposal.fileName, mimeType: proposal.mimeType }; }
    catch { throw new ServiceUnavailableException({ code: 'OPPORTUNITY_PROPOSAL_UNAVAILABLE', message: 'The proposal content is temporarily unavailable.' }); }
  }
  async opportunityAttachments(request: ApiRequestDto, opportunityId: string): Promise<OpportunityAttachmentDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const canViewBusinessLine = hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES);
    const attachments = await this.repository.listAttachments({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll, canViewBusinessLine });
    if (!attachments) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    return attachments;
  }
  async addOpportunityAttachment(request: ApiRequestDto, opportunityId: string, file: IncomingMediaFile | undefined): Promise<OpportunityAttachmentDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    if (!file?.buffer?.byteLength) throw new BadRequestException({ code: 'OPPORTUNITY_ATTACHMENT_REQUIRED', message: 'Choose a PDF, JPEG, or PNG file to attach.' });
    if (file.buffer.byteLength > OPPORTUNITY_ATTACHMENT_MAX_BYTES) throw new PayloadTooLargeException({ code: 'OPPORTUNITY_ATTACHMENT_TOO_LARGE', message: 'Opportunity attachments must be 15 MiB or smaller.' });
    const mimeType = this.detectOpportunityAttachmentMime(file.buffer);
    if (!mimeType || file.mimetype && file.mimetype !== mimeType) throw new BadRequestException({ code: 'OPPORTUNITY_ATTACHMENT_TYPE_INVALID', message: 'The file content must match a supported PDF, JPEG, or PNG type.' });
    const id = randomUUID();
    let storageKey: string;
    try { storageKey = await this.storage.put(context.organizationId, id, file.buffer, mimeType); }
    catch { throw new ServiceUnavailableException({ code: 'OPPORTUNITY_ATTACHMENT_STORAGE_UNAVAILABLE', message: 'The attachment could not be stored. Try again.' }); }
    const fileName = file.originalname.replace(/[\\/\r\n"\u0000-\u001f]/g, '_').slice(0, 160) || 'attachment';
    let created: OpportunityAttachmentDto | null;
    try { created = await this.repository.createAttachment({ organizationId: context.organizationId, opportunityId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), fileName, mimeType, fileSize: file.buffer.byteLength, storageKey, correlationId: request.correlationId ?? undefined }); }
    catch { await this.storage.remove(storageKey).catch(() => undefined); throw new ServiceUnavailableException({ code: 'OPPORTUNITY_ATTACHMENT_SAVE_FAILED', message: 'Attachment details could not be saved. Try again.' }); }
    if (!created) {
      await this.storage.remove(storageKey).catch(() => undefined);
      throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    }
    return created;
  }
  private detectOpportunityAttachmentMime(buffer: Buffer): typeof OPPORTUNITY_ATTACHMENT_MIME_TYPES[number] | null {
    if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
    return null;
  }
  async downloadOpportunityAttachment(request: ApiRequestDto, opportunityId: string, attachmentId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const attachment = await this.repository.attachmentContent({ organizationId: context.organizationId, opportunityId, attachmentId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), correlationId: request.correlationId ?? undefined });
    if (!attachment) throw new NotFoundException({ code: 'OPPORTUNITY_ATTACHMENT_NOT_FOUND', message: 'Attachment was not found in the active business line.' });
    try { if (!await this.storage.exists(attachment.storageKey)) throw new Error('Missing attachment'); return { stream: await this.storage.read(attachment.storageKey), fileName: attachment.fileName, mimeType: attachment.mimeType }; }
    catch { throw new ServiceUnavailableException({ code: 'OPPORTUNITY_ATTACHMENT_UNAVAILABLE', message: 'The attachment content is temporarily unavailable.' }); }
  }
  async deleteOpportunityAttachment(request: ApiRequestDto, opportunityId: string, attachmentId: string): Promise<{ deleted: true }> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const attachment = await this.repository.deleteAttachment({ organizationId: context.organizationId, opportunityId, attachmentId, userId: context.userId, canManageAll: hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), canViewBusinessLine: hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), correlationId: request.correlationId ?? undefined });
    if (!attachment) throw new NotFoundException({ code: 'OPPORTUNITY_ATTACHMENT_NOT_FOUND', message: 'Attachment was not found in the active business line.' });
    try { await this.storage.remove(attachment.storageKey); }
    catch { this.logger.warn(JSON.stringify({ event: 'opportunity_attachment_storage_cleanup_failed', organizationId: context.organizationId, opportunityId, attachmentId })); }
    return { deleted: true };
  }
  async pipelines(request: ApiRequestDto): Promise<PipelinesDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    return this.pipelinesRepository.list(context.organizationId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES));
  }
  async createPipeline(request: ApiRequestDto, dto: CreatePipelineDto): Promise<PipelinesDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipelines.' });
    const result = await this.pipelinesRepository.create(new PipelineRepositoryCreateDto(context.organizationId, context.userId, dto.name, request.correlationId, dto.businessLineId));
    if (result === 'duplicate_name') throw new ConflictException({ code: 'PIPELINE_NAME_EXISTS', message: 'A pipeline with this name already exists.' });
    if (result === 'limit_reached') throw new ConflictException({ code: 'PIPELINE_LIMIT_REACHED', message: 'The organization has reached its active pipeline limit.' });
    if (result === 'business_line_not_found') throw new NotFoundException({ code: 'BUSINESS_LINE_NOT_FOUND', message: 'Business line was not found in the active organization.' });
    return result;
  }
  async updatePipeline(request: ApiRequestDto, pipelineId: string, dto: UpdatePipelineDto): Promise<PipelinesDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipelines.' });
    const result = await this.pipelinesRepository.update(new PipelineRepositoryUpdateDto(context.organizationId, context.userId, pipelineId, dto.name, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found.' });
    if (result === 'duplicate_name') throw new ConflictException({ code: 'PIPELINE_NAME_EXISTS', message: 'A pipeline with this name already exists.' });
    return result;
  }
  async setDefaultPipeline(request: ApiRequestDto, pipelineId: string): Promise<PipelinesDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipelines.' });
    const result = await this.pipelinesRepository.setDefault(context.organizationId, context.userId, pipelineId, request.correlationId);
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found.' });
    return result;
  }
  async archivePipeline(request: ApiRequestDto, pipelineId: string): Promise<PipelinesDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipelines.' });
    const result = await this.pipelinesRepository.archive(new PipelineRepositoryArchiveDto(context.organizationId, context.userId, pipelineId, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found.' });
    if (result === 'default_pipeline') throw new ConflictException({ code: 'DEFAULT_PIPELINE_LOCKED', message: 'Choose a different default before archiving this pipeline.' });
    if (result === 'pipeline_in_use') throw new ConflictException({ code: 'PIPELINE_IN_USE', message: 'Move opportunities to another pipeline before archiving this pipeline.' });
    return result;
  }
  async pipelineStages(request: ApiRequestDto, pipelineId?: string): Promise<PipelineStagesDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const canManage = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const resolvedPipelineId = pipelineId ?? await this.pipelinesRepository.ensureDefault(context.organizationId);
    if (!await this.pipelinesRepository.canAccessPipeline(context.organizationId, resolvedPipelineId, context.userId, canManage)) {
      throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found in the active business line.' });
    }
    const result = await this.pipelineStagesRepository.list(context.organizationId, resolvedPipelineId, canManage);
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found in the active organization.' });
    return result;
  }
  async createPipelineStage(request: ApiRequestDto, dto: CreatePipelineStageDto) {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_STAGE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipeline stages.' });
    const pipelineId = dto.pipelineId ?? await this.pipelinesRepository.ensureDefault(context.organizationId);
    const result = await this.pipelineStagesRepository.create(new PipelineStageRepositoryCreateDto(context.organizationId, context.userId, pipelineId, dto.name, dto.afterStageKey, request.correlationId));
    if (result === 'duplicate_name') throw new ConflictException({ code: 'PIPELINE_STAGE_NAME_EXISTS', message: 'A pipeline stage with this name already exists.' });
    if (result === 'invalid_position') throw new ConflictException({ code: 'PIPELINE_STAGE_INVALID_POSITION', message: 'Choose an active open stage as the insertion point.' });
    if (result === 'limit_reached') throw new ConflictException({ code: 'PIPELINE_STAGE_LIMIT_REACHED', message: 'This pipeline has reached its custom stage limit.' });
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found.' });
    return result;
  }
  async updatePipelineStage(request: ApiRequestDto, key: string, dto: UpdatePipelineStageDto) {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_STAGE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipeline stages.' });
    const pipelineId = dto.pipelineId ?? await this.pipelinesRepository.ensureDefault(context.organizationId);
    const result = await this.pipelineStagesRepository.update(new PipelineStageRepositoryUpdateDto(context.organizationId, context.userId, pipelineId, key, dto.name, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_STAGE_NOT_FOUND', message: 'Pipeline stage was not found.' });
    if (result === 'system_stage') throw new ConflictException({ code: 'PIPELINE_SYSTEM_STAGE_LOCKED', message: 'System stages cannot be renamed.' });
    if (result === 'duplicate_name') throw new ConflictException({ code: 'PIPELINE_STAGE_NAME_EXISTS', message: 'A pipeline stage with this name already exists.' });
    return result;
  }
  async reorderPipelineStages(request: ApiRequestDto, dto: ReorderPipelineStagesDto) {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_STAGE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipeline stages.' });
    const pipelineId = dto.pipelineId ?? await this.pipelinesRepository.ensureDefault(context.organizationId);
    const result = await this.pipelineStagesRepository.reorder(new PipelineStageRepositoryReorderDto(context.organizationId, context.userId, pipelineId, dto.stageKeys, request.correlationId));
    if (result === 'invalid_order') throw new ConflictException({ code: 'PIPELINE_STAGE_INVALID_ORDER', message: 'The requested order must include every active stage and keep system stages in their required order.' });
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found.' });
    return result;
  }
  async archivePipelineStage(request: ApiRequestDto, key: string, requestedPipelineId?: string) {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_STAGE_MANAGEMENT_FORBIDDEN', message: 'Only sales managers can manage pipeline stages.' });
    const pipelineId = requestedPipelineId ?? await this.pipelinesRepository.ensureDefault(context.organizationId);
    const result = await this.pipelineStagesRepository.archive(new PipelineStageRepositoryArchiveDto(context.organizationId, context.userId, pipelineId, key, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: 'PIPELINE_STAGE_NOT_FOUND', message: 'Pipeline stage was not found.' });
    if (result === 'system_stage') throw new ConflictException({ code: 'PIPELINE_SYSTEM_STAGE_LOCKED', message: 'System stages cannot be archived.' });
    if (result === 'stage_in_use') throw new ConflictException({ code: 'PIPELINE_STAGE_IN_USE', message: 'Move opportunities to another stage before archiving this stage.' });
    return result;
  }
  async listAssignees(request: ApiRequestDto): Promise<OpportunityAssigneeDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (!canManageAll && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'OPPORTUNITY_ASSIGNMENT_FORBIDDEN', message: 'Only closers and sales managers can assign opportunities.' });
    return this.repository.listAssignees(context.organizationId, context.userId, canManageAll);
  }
  async assignOwner(request: ApiRequestDto, opportunityId: string, dto: AssignOpportunityOwnerDto): Promise<OpportunityRecordDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (!canManageAll && (!hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES) || dto.ownerUserId !== context.userId)) throw new ForbiddenException({ code: 'OPPORTUNITY_ASSIGNMENT_FORBIDDEN', message: 'Closers can only assign an unassigned opportunity to themselves.' });
    await this.pipelinesRepository.ensureDefault(context.organizationId);
    const result = await this.repository.assignOwner(new OpportunityRepositoryAssignOwnerDto(context.organizationId, opportunityId, dto.ownerUserId, context.userId, request.correlationId, !canManageAll));
    if (result === 'invalid_assignee') throw new ConflictException({ code: 'INVALID_OPPORTUNITY_ASSIGNEE', message: 'The selected user must be an active closer assigned to this business line.' });
    if (result === 'terminal_opportunity') throw new ConflictException({ code: 'CLOSED_OPPORTUNITY_OWNER_LOCKED', message: 'Closed opportunities cannot be reassigned.' });
    if (!result) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active organization.' });
    return result;
  }
  async list(request: ApiRequestDto, query: ListOpportunitiesQueryDto): Promise<OpportunityRecordDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.pipelinesRepository.ensureDefault(context.organizationId);
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const lineIds = canManageAll ? null : await this.pipelinesRepository.accessibleBusinessLineIds(context.organizationId, context.userId);
    if (query.businessLineId && lineIds && !lineIds.includes(query.businessLineId)) throw new NotFoundException({ code: 'BUSINESS_LINE_NOT_FOUND', message: 'Business line was not found in the active organization.' });
    return this.repository.list(new OpportunityRepositoryListDto(context.organizationId, context.userId, canManageAll, hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), query, lineIds));
  }
  async page(request: ApiRequestDto, query: ListOpportunitiesQueryDto): Promise<OpportunityPageDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.pipelinesRepository.ensureDefault(context.organizationId);
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const lineIds = canManageAll ? null : await this.pipelinesRepository.accessibleBusinessLineIds(context.organizationId, context.userId);
    if (query.businessLineId && lineIds && !lineIds.includes(query.businessLineId)) throw new NotFoundException({ code: 'BUSINESS_LINE_NOT_FOUND', message: 'Business line was not found in the active organization.' });
    return this.repository.page(new OpportunityRepositoryListDto(context.organizationId, context.userId, canManageAll, hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), query, lineIds));
  }
  async summary(request: ApiRequestDto, query: ListOpportunitiesQueryDto): Promise<OpportunityPipelineSummaryDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.pipelinesRepository.ensureDefault(context.organizationId);
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    const lineIds = canManageAll ? null : await this.pipelinesRepository.accessibleBusinessLineIds(context.organizationId, context.userId);
    if (query.businessLineId && lineIds && !lineIds.includes(query.businessLineId)) throw new NotFoundException({ code: 'BUSINESS_LINE_NOT_FOUND', message: 'Business line was not found in the active organization.' });
    return this.repository.summary(new OpportunityRepositoryListDto(context.organizationId, context.userId, canManageAll, hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES), query, lineIds));
  }
  private requireOpportunityRecordAccess(role: string): void {
    if (!hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'OPPORTUNITY_RECORD_ACCESS_FORBIDDEN', message: 'This role cannot access individual opportunity records.' });
  }
  private async requireOpportunityLineAccess(organizationId: string, userId: string, role: string, opportunityId: string): Promise<void> {
    if (!await this.repository.canAccessOpportunity(organizationId, opportunityId, userId, hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES))) {
      throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    }
  }
  async transition(request: ApiRequestDto, opportunityId: string, dto: TransitionOpportunityDto): Promise<OpportunityRecordDto> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only closers and sales managers can update opportunity stages.' });
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (dto.ownerUserId !== undefined && !canManageAll && (!hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES) || dto.ownerUserId !== context.userId)) throw new ForbiddenException({ code: 'OPPORTUNITY_ASSIGNMENT_FORBIDDEN', message: 'Closers can only assign an unassigned opportunity to themselves.' });
    if (dto.ownerUserId !== undefined && (dto.expectedStage === 'won' || dto.expectedStage === 'lost')) throw new ConflictException({ code: 'CLOSED_OPPORTUNITY_OWNER_LOCKED', message: 'Closed opportunities cannot be reassigned.' });
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    if (dto.expectedStage === 'won' && (dto.stage !== dto.expectedStage || dto.pipelineId !== dto.expectedPipelineId)) throw new ConflictException({ code: 'OPPORTUNITY_TERMINAL', message: 'A won opportunity cannot be moved.' });
    if (dto.expectedStage === 'lost' && dto.stage !== 'lost' && !dto.reason?.trim()) throw new ConflictException({ code: 'OPPORTUNITY_REOPEN_REASON_REQUIRED', message: 'A reason is required to reopen a lost opportunity.' });
    if (dto.pipelineId && dto.expectedPipelineId && dto.pipelineId !== dto.expectedPipelineId && !hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: 'PIPELINE_TRANSFER_FORBIDDEN', message: 'Only sales managers can move opportunities between pipelines.' });
    await this.pipelinesRepository.ensureDefault(context.organizationId);
    if (dto.pipelineId && dto.expectedPipelineId && dto.pipelineId !== dto.expectedPipelineId) {
      const targetStages = await this.pipelineStagesRepository.list(context.organizationId, dto.pipelineId, false);
      if (targetStages === 'not_found') throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found in the active organization.' });
      const targetKey = dto.stage === 'custom' ? dto.pipelineStageKey : targetStages.stages.find((stage) => stage.stage === dto.stage)?.key;
      if (!targetStages.stages.some((stage) => stage.key === targetKey && stage.isActive)) throw new ConflictException({ code: 'PIPELINE_STAGE_NOT_FOUND', message: 'Choose an active stage in the selected pipeline.' });
    }
    if (dto.expectedPipelineId !== dto.pipelineId && dto.expectedPipelineId && dto.pipelineId) {
      if (dto.stage === dto.expectedStage && !dto.reason?.trim()) throw new ConflictException({ code: 'PIPELINE_MOVE_REASON_REQUIRED', message: 'Explain why the opportunity is moving to another pipeline.' });
    }
    const result = await this.repository.transition(new OpportunityRepositoryTransitionDto(context.organizationId, opportunityId, context.userId, canManageAll, dto, request.correlationId, hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
    if (result === 'different_business_line') throw new ConflictException({ code: 'OPPORTUNITY_CROSS_BUSINESS_LINE_MOVE_FORBIDDEN', message: 'An opportunity cannot be moved to a pipeline from another business line.' });
    if (result === 'invalid_assignee') throw new ConflictException({ code: 'INVALID_OPPORTUNITY_ASSIGNEE', message: 'The selected user must be an active closer assigned to this business line.' });
    if (!result) throw new ConflictException({ code: 'OPPORTUNITY_CHANGED', message: 'The opportunity changed or is not assigned to you. Refresh the pipeline and retry.' });
    return result;
  }
  async create(request: ApiRequestDto, dto: CreateOpportunityDto): Promise<{ id: string }> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'OPPORTUNITY_CREATE_FORBIDDEN', message: 'This role cannot create opportunities.' });
    const canManage = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (!await this.pipelinesRepository.canAccessPipeline(context.organizationId, dto.pipelineId, context.userId, canManage)) throw new NotFoundException({ code: 'PIPELINE_NOT_FOUND', message: 'Pipeline was not found in the active business line.' });
    const result = await this.repository.create({ organizationId: context.organizationId, actorUserId: context.userId, values: dto, correlationId: request.correlationId ?? null });
    if (result === 'not_found') throw new NotFoundException({ code: 'LEAD_OR_PIPELINE_NOT_FOUND', message: 'Lead or pipeline was not found in the active organization.' });
    if (result === 'lead_ineligible') throw new ConflictException({ code: 'LEAD_PIPELINE_MISMATCH', message: 'Choose a lead from the selected business line.' });
    if (result === 'stage_unavailable') throw new ConflictException({ code: 'PIPELINE_STAGE_NOT_FOUND', message: 'Choose an active open stage in the selected pipeline.' });
    if (result === 'already_exists') throw new ConflictException({ code: 'OPPORTUNITY_ALREADY_EXISTS', message: 'This lead already has an opportunity.' });
    return { id: result };
  }
  async updateNextAction(request: ApiRequestDto, opportunityId: string, dto: UpdateOpportunityNextActionInputDto): Promise<{ updated: true }> {
    const context = await this.tenantAccess.require(request, 'update', 'pipeline');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES) && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only closers and sales managers can update an opportunity next action.' });
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const result = await this.repository.updateNextAction(new OpportunityNextActionUpdateRepositoryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), dto, request.correlationId));
    if (result === 'terminal_opportunity') throw new ConflictException({ code: 'OPPORTUNITY_TERMINAL', message: 'A closed opportunity cannot receive a next action.' });
    if (result === 'changed') throw new ConflictException({ code: 'OPPORTUNITY_CHANGED', message: 'The opportunity changed. Refresh the pipeline and retry.' });
    if (!result) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active business line.' });
    return { updated: true };
  }
  async history(request: ApiRequestDto, opportunityId: string): Promise<OpportunityHistoryRecordDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    return this.repository.history(new OpportunityRepositoryHistoryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
  }
  async timelineTasks(request: ApiRequestDto, opportunityId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    return this.repository.timelineTasks(new OpportunityRepositoryHistoryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
  }
  async conversationContexts(request: ApiRequestDto, opportunityId: string): Promise<OpportunityConversationContextDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const contexts = await this.repository.conversationContexts(new OpportunityConversationContextsQueryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
    if (!contexts) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active organization.' });
    return contexts;
  }
  async inboxConversations(request: ApiRequestDto, opportunityId: string) {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    const rows = await this.repository.inboxConversations(new OpportunityConversationContextsQueryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
    if (!rows) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active organization.' });
    return rows;
  }
  async handoffs(request: ApiRequestDto, opportunityId: string): Promise<OpportunityHandoffDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    return this.repository.handoffs(new OpportunityRepositoryHistoryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
  }
  async commitments(request: ApiRequestDto, opportunityId: string): Promise<OpportunityCommitmentDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const commitments = await this.repository.commitments(new OpportunityCommitmentsQueryDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
    if (!commitments) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found in the active organization.' });
    return commitments;
  }
  async activities(request: ApiRequestDto, opportunityId: string): Promise<ActivityRecordDto[]> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    this.requireOpportunityRecordAccess(context.role);
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    return this.activitiesRepository.list(new ActivityRepositoryListDto(context.organizationId, opportunityId, context.userId, hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES), hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)));
  }
  async createActivity(request: ApiRequestDto, opportunityId: string, dto: CreateActivityDto): Promise<ActivityRecordDto> {
    const context = await this.tenantAccess.require(request, 'create', 'activities');
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (!canManageAll && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only the opportunity owner and sales managers can add opportunity activities.' });
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const activity = await this.activitiesRepository.create(new ActivityRepositoryCreateDto(context.organizationId, opportunityId, context.userId, canManageAll, dto, request.correlationId));
    if (!activity) throw new NotFoundException({ code: 'OPPORTUNITY_NOT_FOUND', message: 'Opportunity was not found or is not assigned to you in the active organization.' });
    return activity;
  }
  async deleteActivity(request: ApiRequestDto, opportunityId: string, activityId: string): Promise<{ deleted: true }> {
    const context = await this.tenantAccess.require(request, 'update', 'activities');
    this.requireOpportunityRecordAccess(context.role);
    const canManageAll = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    if (!canManageAll && !hasOrganizationRole(context.role, ORGANIZATION_CLOSER_ROLES)) throw new ForbiddenException({ code: 'CLOSER_ROLE_REQUIRED', message: 'Only the opportunity owner and sales managers can delete opportunity activities.' });
    await this.requireOpportunityLineAccess(context.organizationId, context.userId, context.role, opportunityId);
    const deleted = await this.activitiesRepository.delete(new ActivityRepositoryDeleteDto(context.organizationId, opportunityId, activityId, context.userId, canManageAll, request.correlationId));
    if (!deleted) throw new NotFoundException({ code: 'ACTIVITY_NOT_FOUND', message: 'Activity was not found in the active organization or is not assigned to you.' });
    return { deleted: true };
  }
}
