import { request } from '../request';
import { aiUsageReportSchema, dailyActivityReportSchema, funnelReportSchema, monthlyContactTrendSchema, responseWaitReportSchema } from '../contracts';


export const reportsApi = {
    funnel: (from: string, to: string, businessLineId?: string, section?: 'overview' | 'leads' | 'pipeline') => request(`/api/v1/reports/funnel?${new URLSearchParams({ from, to, ...(businessLineId ? { businessLineId } : {}), ...(section ? { section } : {}) })}`, funnelReportSchema),
    aiUsage: (from: string, to: string, businessLineId?: string) => request(`/api/v1/reports/ai-usage?${new URLSearchParams({ from, to, ...(businessLineId ? { businessLineId } : {}) })}`, aiUsageReportSchema),
    dailyActivity: (scope: 'mine' | 'team', date?: string, businessLineId?: string) => request(`/api/v1/reports/daily-activity?${new URLSearchParams({ scope, ...(date ? { date } : {}), ...(businessLineId ? { businessLineId } : {}) })}`, dailyActivityReportSchema),
    monthlyContactTrend: (month: string, businessLineId?: string) => request(`/api/v1/reports/monthly-contact-trend?${new URLSearchParams({ month, ...(businessLineId ? { businessLineId } : {}) })}`, monthlyContactTrendSchema),
    responseWait: (from: string, to: string, businessLineId?: string) => request(`/api/v1/reports/response-wait?${new URLSearchParams({ from, to, ...(businessLineId ? { businessLineId } : {}) })}`, responseWaitReportSchema),
  };
