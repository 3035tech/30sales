import { Controller, Get, Query } from '@nestjs/common';
import { ApiRequest } from '../common/api-request.decorator';
import { ApiRequestDto } from '../common/api-request.dto';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { dailyActivityQuerySchema, forecastReportQuerySchema, funnelReportQuerySchema, monthlyContactTrendQuerySchema, responseWaitQuerySchema } from './reports.dto';
import type { DailyActivityQueryDto, ForecastReportQueryDto, FunnelReportQueryDto, MonthlyContactTrendQueryDto, ResponseWaitQueryDto } from './reports.dto';
import { ReportsService } from './reports.service';

@Controller('api/v1/reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}
  @Get('daily-activity')
  dailyActivity(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(dailyActivityQuerySchema)) query: DailyActivityQueryDto) {
    return this.reportsService.dailyActivity(request, query);
  }
  @Get('monthly-contact-trend')
  monthlyContactTrend(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(monthlyContactTrendQuerySchema)) query: MonthlyContactTrendQueryDto) {
    return this.reportsService.monthlyContactTrend(request, query);
  }
  @Get('funnel')
  funnel(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(funnelReportQuerySchema)) query: FunnelReportQueryDto) {
    return this.reportsService.funnel(request, query);
  }
  @Get('forecast')
  forecast(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(forecastReportQuerySchema)) query: ForecastReportQueryDto) {
    return this.reportsService.forecast(request, query);
  }
  @Get('ai-usage')
  aiUsage(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(funnelReportQuerySchema)) query: FunnelReportQueryDto) {
    return this.reportsService.aiUsage(request, query);
  }
  @Get('response-wait')
  responseWait(@ApiRequest() request: ApiRequestDto, @Query(new ZodValidationPipe(responseWaitQuerySchema)) query: ResponseWaitQueryDto) {
    return this.reportsService.responseWait(request, query);
  }
}
