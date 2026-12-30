import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ApiRequestDto } from '../common/api-request.dto';
import { TenantAccessService } from '../common/tenant-access.service';
import { AiUsageReportDto, DailyActivityQueryDto, DailyActivityReportDto, DailyActivityRepositoryQueryDto, ForecastReportDto, ForecastReportQueryDto, ForecastReportRepositoryQueryDto, FunnelReportDto, FunnelReportQueryDto, FunnelReportRepositoryQueryDto, MonthlyContactTrendDto, MonthlyContactTrendQueryDto, MonthlyContactTrendRepositoryQueryDto, ResponseWaitQueryDto, ResponseWaitReportDto, ResponseWaitRepositoryQueryDto } from './reports.dto';
import { ReportsRepository } from './reports.repository';
import { hasOrganizationRole, ORGANIZATION_MANAGEMENT_ROLES, ORGANIZATION_REPORT_ROLES } from '../auth/authorization.constants';

@Injectable()
export class ReportsService {
  constructor(private readonly tenantAccess: TenantAccessService, private readonly repository: ReportsRepository) {}
  async dailyActivity(request: ApiRequestDto, query: DailyActivityQueryDto): Promise<DailyActivityReportDto> {
    const scope = query.scope === 'team' ? 'reports' : 'leads';
    const context = await this.tenantAccess.require(request, 'read', scope);
    if (query.scope === 'team' && !hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide activity reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.dailyActivity(new DailyActivityRepositoryQueryDto(context.organizationId, query.scope === 'mine' ? context.userId : null, query.date, businessLineIds));
  }
  async monthlyContactTrend(request: ApiRequestDto, query: MonthlyContactTrendQueryDto): Promise<MonthlyContactTrendDto> {
    const context = await this.tenantAccess.require(request, 'read', 'reports');
    if (!hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide activity reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.monthlyContactTrend(new MonthlyContactTrendRepositoryQueryDto(context.organizationId, query.month, businessLineIds));
  }
  async funnel(request: ApiRequestDto, query: FunnelReportQueryDto): Promise<FunnelReportDto> {
    const context = await this.tenantAccess.require(request, 'read', 'reports');
    if (!hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.funnel(new FunnelReportRepositoryQueryDto(context.organizationId, query, businessLineIds));
  }
  async forecast(request: ApiRequestDto, query: ForecastReportQueryDto): Promise<ForecastReportDto> {
    const context = await this.tenantAccess.require(request, 'read', 'reports');
    if (!hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.forecast(new ForecastReportRepositoryQueryDto(context.organizationId, query, businessLineIds));
  }
  async aiUsage(request: ApiRequestDto, query: FunnelReportQueryDto): Promise<AiUsageReportDto> {
    const context = await this.tenantAccess.require(request, 'read', 'reports');
    if (!hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.aiUsage(new FunnelReportRepositoryQueryDto(context.organizationId, query, businessLineIds));
  }
  async responseWait(request: ApiRequestDto, query: ResponseWaitQueryDto): Promise<ResponseWaitReportDto> {
    const context = await this.tenantAccess.require(request, 'read', 'reports');
    if (!hasOrganizationRole(context.role, ORGANIZATION_REPORT_ROLES)) throw new ForbiddenException({ code: 'REPORT_ACCESS_FORBIDDEN', message: 'This role cannot access organization-wide reports.' });
    const businessLineIds = await this.resolveBusinessLineIds(context.organizationId, context.userId, context.role, query.businessLineId);
    return this.repository.responseWait(new ResponseWaitRepositoryQueryDto(context.organizationId, query, businessLineIds));
  }

  private async resolveBusinessLineIds(organizationId: string, userId: string, role: string, selectedBusinessLineId?: string): Promise<readonly string[] | null> {
    const canManageAll = hasOrganizationRole(role, ORGANIZATION_MANAGEMENT_ROLES);
    const accessibleIds = canManageAll ? null : await this.repository.listAccessibleBusinessLineIds(organizationId, userId);
    if (!selectedBusinessLineId) return accessibleIds;
    if (accessibleIds && !accessibleIds.includes(selectedBusinessLineId)) throw new ForbiddenException({ code: 'BUSINESS_LINE_ACCESS_FORBIDDEN', message: 'You are not assigned to the selected business line.' });
    if (!accessibleIds && !await this.repository.isActiveBusinessLine(organizationId, selectedBusinessLineId)) throw new BadRequestException({ code: 'BUSINESS_LINE_UNAVAILABLE', message: 'The selected business line is not active in the current organization.' });
    return [selectedBusinessLineId];
  }
}
