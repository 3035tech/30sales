import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { TenantAccessService } from '../common/tenant-access.service';
import { ORGANIZATION_MANAGEMENT_ROLES, hasOrganizationRole } from '../auth/authorization.constants';
import { FollowUpsRepository } from './follow-ups.repository';
import { FOLLOW_UP_ERROR_CODE, type CreateFollowUpSequenceDto, type EnrollLeadDto, type ListEnrollmentsDto } from './follow-ups.dto';
import type { ApiRequestDto } from '../common/api-request.dto';

@Injectable()
export class FollowUpsService {
  constructor(
    private readonly tenantAccess: TenantAccessService,
    private readonly repository: FollowUpsRepository,
  ) {}

  async listSequences(request: ApiRequestDto) {
    const ctx = await this.tenantAccess.require(request, 'read');
    return this.repository.listSequences(ctx.organizationId);
  }

  async createSequence(request: ApiRequestDto, dto: CreateFollowUpSequenceDto) {
    const ctx = await this.tenantAccess.require(request, 'create');
    if (!hasOrganizationRole(ctx.role, ORGANIZATION_MANAGEMENT_ROLES)) {
      throw new ForbiddenException({ code: 'FOLLOW_UP_SEQUENCE_MANAGE_FORBIDDEN', message: 'Only managers can create follow-up sequences.' });
    }
    return this.repository.createSequence(ctx.organizationId, ctx.userId, dto);
  }

  async deleteSequence(request: ApiRequestDto, sequenceId: string) {
    const ctx = await this.tenantAccess.require(request, 'update');
    if (!hasOrganizationRole(ctx.role, ORGANIZATION_MANAGEMENT_ROLES)) {
      throw new ForbiddenException({ code: 'FOLLOW_UP_SEQUENCE_MANAGE_FORBIDDEN', message: 'Only managers can delete follow-up sequences.' });
    }
    const deleted = await this.repository.deleteSequence(ctx.organizationId, sequenceId);
    if (!deleted) throw new NotFoundException({ code: FOLLOW_UP_ERROR_CODE.sequenceNotFound, message: 'Follow-up sequence not found.' });
    return { deleted: true as const };
  }

  async enrollLead(request: ApiRequestDto, dto: EnrollLeadDto) {
    const ctx = await this.tenantAccess.require(request, 'create');
    return this.repository.enrollLead(ctx.organizationId, ctx.userId, dto);
  }

  async listEnrollments(request: ApiRequestDto, query: ListEnrollmentsDto) {
    const ctx = await this.tenantAccess.require(request, 'read');
    const result = await this.repository.listEnrollments(ctx.organizationId, query);
    return { data: result.data, pagination: { limit: query.limit, offset: query.offset, total: result.total, hasNextPage: query.offset + query.limit < result.total } };
  }

  async stopEnrollment(request: ApiRequestDto, enrollmentId: string) {
    const ctx = await this.tenantAccess.require(request, 'update');
    const stopped = await this.repository.stopEnrollment(ctx.organizationId, enrollmentId);
    if (!stopped) throw new NotFoundException({ code: FOLLOW_UP_ERROR_CODE.enrollmentNotFound, message: 'Enrollment not found.' });
    return { stopped: true as const };
  }
}
