import { request } from '../request';
import { aiUsageReportSchema, dailyActivityReportSchema, funnelReportSchema, monthlyContactTrendSchema, responseWaitReportSchema } from '../contracts';
import { buildQueryString } from '../buildQueryString';


export const reportsApi = {
    funnel: (from: string, to: string, businessLineId?: string, section?: 'overview' | 'leads' | 'pipeline') => request(`/api/v1/reports/funnel${buildQueryString({ from, to, businessLineId, section })}`, funnelReportSchema),
    aiUsage: (from: string, to: string, businessLineId?: string) => request(`/api/v1/reports/ai-usage${buildQueryString({ from, to, businessLineId })}`, aiUsageReportSchema),
    dailyActivity: (scope: 'mine' | 'team', date?: string, businessLineId?: string) => request(`/api/v1/reports/daily-activity${buildQueryString({ scope, date, businessLineId })}`, dailyActivityReportSchema),
    monthlyContactTrend: (month: string, businessLineId?: string) => request(`/api/v1/reports/monthly-contact-trend${buildQueryString({ month, businessLineId })}`, monthlyContactTrendSchema),
    responseWait: (from: string, to: string, businessLineId?: string) => request(`/api/v1/reports/response-wait${buildQueryString({ from, to, businessLineId })}`, responseWaitReportSchema),
  };
