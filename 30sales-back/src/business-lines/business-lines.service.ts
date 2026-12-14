import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, PayloadTooLargeException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES } from '../auth/authorization.constants';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import { BusinessLineCreateCommandDto, BusinessLineListDto, BusinessLineMembersCommandDto, BusinessLineMembersDto, BusinessLineProposalProfileDto, BusinessLineProposalTemplateDto, BusinessLineRecordDto, BusinessLineUpdateCommandDto, type CreateBusinessLineDto, type SetBusinessLineMembersDto, type UpdateBusinessLineDto, type UpdateBusinessLineProposalProfileDto, type UpdateBusinessLineProposalTemplateDto } from './business-lines.dto';
import { BUSINESS_LINE_ERROR } from './business-lines.constants';
import { BusinessLinesRepository } from './business-lines.repository';
import { MEDIA_STORAGE, type MediaStorage } from '../attachments/media-storage';
import type { IncomingMediaFile } from '../inbox/outbound-media';
const BUSINESS_LINE_LOGO_MAX_BYTES = 2 * 1024 * 1024;

@Injectable()
export class BusinessLinesService {
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: BusinessLinesRepository, @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage) {}

  async list(request: ApiRequestDto): Promise<BusinessLineListDto> {
    const context = await this.tenantAccess.require(request, 'read', 'pipeline');
    const canManage = hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES);
    return this.repository.list(context.organizationId, context.userId, canManage);
  }

  async create(request: ApiRequestDto, input: CreateBusinessLineDto): Promise<BusinessLineRecordDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.create(new BusinessLineCreateCommandDto(context.organizationId, context.userId, input, request.correlationId, context.isPlatformOrganizationContext));
    if (result === 'creator_not_member') throw new ForbiddenException({ code: BUSINESS_LINE_ERROR.creatorMembershipMissing, message: 'The business line creator must be an active member of the organization.' });
    if (result === 'duplicate_slug') throw new ConflictException({ code: BUSINESS_LINE_ERROR.duplicateSlug, message: 'A business line with this identifier already exists.' });
    return result;
  }

  async update(request: ApiRequestDto, businessLineId: string, input: UpdateBusinessLineDto): Promise<BusinessLineRecordDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.update(new BusinessLineUpdateCommandDto(context.organizationId, context.userId, businessLineId, input, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    if (result === 'duplicate_slug') throw new ConflictException({ code: BUSINESS_LINE_ERROR.duplicateSlug, message: 'A business line with this identifier already exists.' });
    if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot be changed.' });
    if (result === 'last_active_line') throw new ConflictException({ code: 'BUSINESS_LINE_LAST_ACTIVE', message: 'At least one active business line must remain.' });
    if (result === 'invalid_transition') throw new UnprocessableEntityException({ code: 'BUSINESS_LINE_INVALID_TRANSITION', message: 'The requested business line status transition is not allowed.' });
    return result;
  }

  async listMembers(request: ApiRequestDto, businessLineId: string): Promise<BusinessLineMembersDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.listMembers(context.organizationId, businessLineId);
    if (!result) throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    return result;
  }

  async setMembers(request: ApiRequestDto, businessLineId: string, input: SetBusinessLineMembersDto): Promise<BusinessLineMembersDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.setMembers(new BusinessLineMembersCommandDto(context.organizationId, context.userId, businessLineId, input.memberUserIds, request.correlationId));
    if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot change team membership.' });
    if (result === 'invalid_members') throw new UnprocessableEntityException({ code: BUSINESS_LINE_ERROR.invalidMembers, message: 'Every selected user must be a member of the active organization.' });
    return result;
  }

  async proposalProfile(request: ApiRequestDto, businessLineId: string): Promise<BusinessLineProposalProfileDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.proposalProfile(context.organizationId, businessLineId);
    if (!result) throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    return result;
  }

  async updateProposalProfile(request: ApiRequestDto, businessLineId: string, input: UpdateBusinessLineProposalProfileDto): Promise<BusinessLineProposalProfileDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.updateProposalProfile({ organizationId: context.organizationId, businessLineId, actorUserId: context.userId, profile: input, correlationId: request.correlationId });
    if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot be changed.' });
    return result;
  }

  async proposalTemplate(request: ApiRequestDto, businessLineId: string): Promise<BusinessLineProposalTemplateDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.proposalTemplate(context.organizationId, businessLineId);
    if (!result) throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    return result;
  }

  async publishProposalTemplate(request: ApiRequestDto, businessLineId: string, input: UpdateBusinessLineProposalTemplateDto): Promise<BusinessLineProposalTemplateDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.publishProposalTemplate({ organizationId: context.organizationId, businessLineId, actorUserId: context.userId, template: input, correlationId: request.correlationId });
    if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot be changed.' });
    return result;
  }

  async proposalLogo(request: ApiRequestDto, businessLineId: string) {
    const context = await this.requireManager(request);
    const logo = await this.repository.proposalLogo(context.organizationId, businessLineId);
    if (!logo) throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line logo was not found.' });
    try { if (!await this.storage.exists(logo.storageKey)) throw new Error('Missing logo'); return { stream: await this.storage.read(logo.storageKey), mimeType: logo.mimeType }; }
    catch { throw new ServiceUnavailableException({ code: 'BUSINESS_LINE_LOGO_UNAVAILABLE', message: 'The business line logo is temporarily unavailable.' }); }
  }

  async uploadProposalLogo(request: ApiRequestDto, businessLineId: string, file: IncomingMediaFile | undefined): Promise<BusinessLineProposalProfileDto> {
    const context = await this.requireManager(request);
    if (!file || file.buffer.byteLength === 0) throw new BadRequestException({ code: 'BUSINESS_LINE_LOGO_REQUIRED', message: 'Choose a PNG or JPEG logo.' });
    if (file.size > BUSINESS_LINE_LOGO_MAX_BYTES || file.buffer.byteLength > BUSINESS_LINE_LOGO_MAX_BYTES) throw new PayloadTooLargeException({ code: 'BUSINESS_LINE_LOGO_TOO_LARGE', message: 'The logo exceeds the 2 MiB limit.' });
    const claimedMime = file.mimetype.toLowerCase().split(';', 1)[0]?.trim();
    const signature = file.buffer;
    const mimeType = claimedMime === 'image/png' && signature.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : claimedMime === 'image/jpeg' && signature[0] === 255 && signature[1] === 216 && signature[2] === 255 ? 'image/jpeg' : null;
    if (!mimeType) throw new BadRequestException({ code: 'BUSINESS_LINE_LOGO_INVALID', message: 'The image contents must match PNG or JPEG format.' });
    const logoId = randomUUID();
    let storageKey: string;
    try { storageKey = await this.storage.putBusinessLineLogo(context.organizationId, businessLineId, logoId, file.buffer, mimeType); }
    catch { throw new ServiceUnavailableException({ code: 'BUSINESS_LINE_LOGO_STORAGE_FAILED', message: 'The business line logo could not be stored.' }); }
    try {
      const result = await this.repository.setProposalLogo({ organizationId: context.organizationId, businessLineId, actorUserId: context.userId, storageKey, mimeType, correlationId: request.correlationId });
      if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
      if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot be changed.' });
      return await this.repository.proposalProfile(context.organizationId, businessLineId) as BusinessLineProposalProfileDto;
    } catch (error) { await this.storage.remove(storageKey).catch(() => undefined); throw error; }
  }

  async removeProposalLogo(request: ApiRequestDto, businessLineId: string): Promise<BusinessLineProposalProfileDto> {
    const context = await this.requireManager(request);
    const result = await this.repository.clearProposalLogo({ organizationId: context.organizationId, businessLineId, actorUserId: context.userId, correlationId: request.correlationId });
    if (result === 'not_found') throw new NotFoundException({ code: BUSINESS_LINE_ERROR.notFound, message: 'Business line was not found.' });
    if (result === 'archived') throw new ConflictException({ code: 'BUSINESS_LINE_ARCHIVED', message: 'Archived business lines cannot be changed.' });
    return await this.repository.proposalProfile(context.organizationId, businessLineId) as BusinessLineProposalProfileDto;
  }

  private async requireManager(request: ApiRequestDto) {
    const context = await this.tenantAccess.require(request, 'update', 'leads');
    if (!hasOrganizationRole(context.role, ORGANIZATION_MANAGEMENT_ROLES)) throw new ForbiddenException({ code: BUSINESS_LINE_ERROR.managementForbidden, message: 'Only organization managers can manage business lines.' });
    return context;
  }
}
