import { z } from 'zod';

export const funnelReportQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  businessLineId: z.string().uuid().optional(),
  section: z.enum(['overview', 'leads', 'pipeline']).optional(),
}).strict().refine((query) => query.from <= query.to, { message: 'The start date must be before or equal to the end date.', path: ['from'] });
export const dailyActivityQuerySchema = z.object({ date: z.string().date().optional(), businessLineId: z.string().uuid().optional(), scope: z.enum(['mine', 'team']).default('mine') }).strict();
export const monthlyContactTrendQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), businessLineId: z.string().uuid().optional() }).strict();
export const responseWaitQuerySchema = funnelReportQuerySchema.refine((query) => {
  const from = new Date(`${query.from}T00:00:00Z`).getTime();
  const to = new Date(`${query.to}T00:00:00Z`).getTime();
  return to - from <= 365 * 24 * 60 * 60 * 1000;
}, { message: 'The selected period cannot exceed 366 days.', path: ['to'] });
export const forecastReportQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  granularity: z.enum(['week', 'month']),
  businessLineId: z.string().uuid().optional(),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
  limit: z.coerce.number().int().min(10).max(100).default(25),
  sortBy: z.enum(['periodStart', 'ownerName', 'category', 'currency', 'amount', 'opportunityCount']).default('periodStart'),
  sortDirection: z.enum(['asc', 'desc']).default('asc'),
}).strict().refine((query) => query.from <= query.to, { message: 'The start date must be before or equal to the end date.', path: ['from'] }).refine((query) => {
  const from = new Date(`${query.from}T00:00:00Z`).getTime();
  const to = new Date(`${query.to}T00:00:00Z`).getTime();
  return to - from <= 400 * 24 * 60 * 60 * 1000;
}, { message: 'The forecast range cannot exceed 400 days.', path: ['to'] });
export type DailyActivityQueryDto = z.infer<typeof dailyActivityQuerySchema>;
export type MonthlyContactTrendQueryDto = z.infer<typeof monthlyContactTrendQuerySchema>;
export type FunnelReportQueryDto = z.infer<typeof funnelReportQuerySchema>;
export type ResponseWaitQueryDto = z.infer<typeof responseWaitQuerySchema>;
export type ForecastReportQueryDto = z.infer<typeof forecastReportQuerySchema>;

export class FunnelReportStageDto { constructor(readonly stage: string, readonly pipelineStageKey: string | null, readonly pipelineStageName: string | null, readonly count: number) {} }
export class FunnelReportStageAgingDto {
  constructor(
    readonly stage: string,
    readonly pipelineStageKey: string | null,
    readonly pipelineStageName: string | null,
    readonly upTo7DaysCount: number,
    readonly days8To14Count: number,
    readonly days15To30Count: number,
    readonly over30DaysCount: number,
  ) {}
}
export class FunnelReportPipelineValueDto {
  constructor(
    readonly stage: string,
    readonly pipelineStageKey: string | null,
    readonly pipelineStageName: string | null,
    readonly currency: string,
    readonly amount: string,
    readonly opportunityCount: number,
  ) {}
}
export class FunnelReportForecastValueDto { constructor(readonly category: string, readonly currency: string, readonly amount: string, readonly opportunityCount: number) {} }
export class ForecastReportRowDto { constructor(readonly periodStart: string, readonly ownerUserId: string | null, readonly ownerName: string | null, readonly category: string, readonly currency: string | null, readonly amount: string | null, readonly opportunityCount: number) {} }
export class ForecastReportDto {
  constructor(
    readonly from: string,
    readonly to: string,
    readonly granularity: 'week' | 'month',
    readonly rows: ForecastReportRowDto[],
    readonly summary: { opportunityCount: number; valuedOpportunityCount: number; unvaluedOpportunityCount: number; byCategoryCurrency: Array<{ category: string; currency: string | null; amount: string | null; opportunityCount: number }> },
    readonly pagination: { offset: number; limit: number; total: number; hasNextPage: boolean },
    readonly generatedAt: string,
  ) {}
}
export class FunnelReportSellerDto { constructor(readonly ownerUserId: string | null, readonly ownerName: string | null, readonly openCount: number, readonly openWithoutNextActionCount: number, readonly overdueNextActionCount: number, readonly wonInPeriodCount: number, readonly lostInPeriodCount: number) {} }
export class FunnelReportDto {
  constructor(
    readonly from: string,
    readonly to: string,
    readonly currentOpenCount: number,
    readonly openWithoutValueCount: number,
    readonly openWithoutNextActionCount: number,
    readonly overdueNextActionCount: number,
    readonly currentStages: FunnelReportStageDto[],
    readonly stageAging: FunnelReportStageAgingDto[],
    readonly pipelineValues: FunnelReportPipelineValueDto[],
    readonly forecastValues: FunnelReportForecastValueDto[],
    readonly createdInPeriodCount: number,
    readonly wonInPeriodCount: number,
    readonly lostInPeriodCount: number,
    readonly wonAmountByCurrency: Array<{ currency: string; amount: string }>,
    readonly lossReasons: Array<{ category: string; count: number }>,
    readonly acceptedHandoffsInPeriodCount: number,
    readonly firstActivityCount: number,
    readonly pendingFirstActivityCount: number,
    readonly averageMinutesToFirstActivity: number | null,
    readonly leadCountsByStatus: Array<{ status: string; count: number }>,
    readonly leadsCreatedInPeriodCount: number,
    readonly salesTrend: SalesTrendPointDto[],
    readonly leadCohorts: LeadCohortPointDto[],
    readonly sellerPerformance: FunnelReportSellerDto[],
    readonly generatedAt: string,
  ) {}
}
export class FunnelReportRepositoryQueryDto { constructor(readonly organizationId: string, readonly query: FunnelReportQueryDto, readonly businessLineIds: readonly string[] | null) {} }
export class ForecastReportRepositoryQueryDto { constructor(readonly organizationId: string, readonly query: ForecastReportQueryDto, readonly businessLineIds: readonly string[] | null) {} }
export class ResponseWaitReportDto {
  constructor(readonly from: string, readonly to: string, readonly rows: Array<{ attendantUserId: string | null; attendantName: string | null; channelId: string; channelName: string; phoneNumber: string; attentionThresholdMinutes: number; overdueThresholdMinutes: number; answeredCount: number; averageWaitMinutes: number | null; medianWaitMinutes: number | null; waitingCount: number; attentionCount: number; overdueCount: number; averageCurrentWaitMinutes: number | null; oldestCurrentWaitMinutes: number | null; noBusinessHours: boolean }>, readonly generatedAt: string) {}
}
export class ResponseWaitRepositoryQueryDto { constructor(readonly organizationId: string, readonly query: ResponseWaitQueryDto, readonly businessLineIds: readonly string[] | null) {} }
export class DailyActivityPointDto {
  constructor(readonly channelId: string, readonly channelName: string, readonly phoneNumber: string, readonly ownerUserId: string | null, readonly ownerName: string | null, readonly newContacts: number, readonly continuations: number, readonly dailyNewContactGoal: number | null, readonly dailyContinuationGoal: number | null, readonly date: string, readonly contactsToday: number, readonly contactsThisMonth: number, readonly dailyContactGoal: number | null, readonly monthlyContactGoal: number | null, readonly newConversationsToday: number, readonly messagesExchangedToday: number, readonly outboundAudioDurationMsToday: number, readonly outboundAudioCountToday: number, readonly outboundAudioDurationCountToday: number) {}
}
export class DailyActivityReportDto { constructor(readonly date: string | null, readonly points: DailyActivityPointDto[], readonly generatedAt: string) {} }
export class DailyActivityRepositoryQueryDto { constructor(readonly organizationId: string, readonly userId: string | null, readonly date: string | undefined, readonly businessLineIds: readonly string[] | null) {} }
export class MonthlyContactTrendSeriesDto { constructor(readonly seriesId: string, readonly ownerUserId: string | null, readonly ownerName: string | null, readonly channelName: string | null, readonly throughDate: string, readonly channelCount: number, readonly channels: Array<{ channelName: string; phoneNumber: string }>, readonly dailyContactGoal: number | null, readonly points: Array<{ date: string; newConversations: number; messagesSent: number; outboundAudioDurationMs: number; contactsToday: number; contactsThisMonth: number }>) {} }
export class MonthlyContactTrendDto { constructor(readonly month: string, readonly series: MonthlyContactTrendSeriesDto[], readonly generatedAt: string) {} }
export class MonthlyContactTrendRepositoryQueryDto { constructor(readonly organizationId: string, readonly month: string, readonly businessLineIds: readonly string[] | null) {} }
export class AiUsagePointDto {
  constructor(readonly date: string, readonly operation: string, readonly status: string, readonly runCount: number, readonly averageLatencyMs: number | null, readonly latencySampleCount: number, readonly estimatedCostUsd: string | null, readonly unpricedRunCount: number, readonly audioDurationMs: number, readonly inputTokens: number, readonly outputTokens: number) {}
}
export class AiUsageReportDto {
  constructor(readonly from: string, readonly to: string, readonly points: AiUsagePointDto[], readonly generatedAt: string) {}
}
export class SalesTrendPointDto {
  constructor(readonly date: string, readonly leadsCreated: number, readonly opportunitiesCreated: number, readonly won: number, readonly lost: number) {}
}
export class LeadCohortPointDto {
  constructor(
    readonly date: string,
    readonly ageDays: number,
    readonly leadCount: number,
    readonly respondedCount: number,
    readonly convertedToSdrCount: number,
    readonly opportunityCount: number,
    readonly respondedRate: number,
    readonly convertedToSdrRate: number,
    readonly opportunityRate: number,
  ) {}
}
