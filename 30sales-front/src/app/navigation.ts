import { ORGANIZATION_ROLE } from '../lib/authorizationConstants'

export type Page = 'home' | 'closerQueue' | 'closerSla' | 'pipelineStages' | 'inbox' | 'leads' | 'accounts' | 'channels' | 'assistant' | 'simulator' | 'tasks' | 'handoffs' | 'pipeline' | 'reports' | 'audit' | 'imports' | 'team' | 'businessLines' | 'followUpSequences' | 'profile'
export const pagePaths: Record<Page, string> = {
  home: '/today', closerQueue: '/closer', closerSla: '/settings/closer-sla', pipelineStages: '/settings/pipeline',
  inbox: '/inbox', leads: '/leads', accounts: '/accounts', channels: '/settings/channels',
  assistant: '/settings/assistant', simulator: '/assistant-simulator', tasks: '/tasks', handoffs: '/handoffs', pipeline: '/pipeline',
  reports: '/reports/funnel', audit: '/settings/audit', imports: '/settings/imports', team: '/settings/team', businessLines: '/settings/business-lines',
  followUpSequences: '/settings/follow-up-sequences',
  profile: '/settings/profile',
}
export const pagesByPath: Record<string, Page> = {
  '/today': 'home', '/closer': 'closerQueue', '/settings/closer-sla': 'closerSla', '/settings/pipeline': 'pipelineStages',
  '/inbox': 'inbox', '/leads': 'leads', '/accounts': 'accounts', '/settings/channels': 'channels',
  '/settings/assistant': 'assistant', '/assistant-simulator': 'simulator', '/tasks': 'tasks', '/handoffs': 'handoffs', '/pipeline': 'pipeline',
  '/reports/funnel': 'reports', '/settings/audit': 'audit', '/settings/imports': 'imports', '/settings/team': 'team', '/settings/business-lines': 'businessLines',
  '/settings/follow-up-sequences': 'followUpSequences',
  '/settings/profile': 'profile',
}
export const navigationPageGroups = {
  daily: ['home', 'tasks'], customers: ['inbox', 'leads', 'accounts'], sales: ['closerQueue', 'handoffs', 'pipeline'],
  configuration: ['channels', 'assistant', 'closerSla', 'pipelineStages', 'businessLines', 'followUpSequences'],
  actions: ['simulator'],
  management: ['reports', 'audit', 'imports', 'team'],
} as const satisfies Record<'daily' | 'customers' | 'sales' | 'configuration' | 'management' | 'actions', readonly Page[]>
export type NavigationGroup = keyof typeof navigationPageGroups
export function navigationGroupForPage(page: Page): NavigationGroup | null {
  return (Object.keys(navigationPageGroups) as NavigationGroup[]).find((group) => navigationPageGroups[group].some((candidate) => candidate === page)) ?? null
}
export const rolePages: Record<string, readonly Page[]> = {
  [ORGANIZATION_ROLE.owner]: ['home', 'closerQueue', 'closerSla', 'pipelineStages', 'inbox', 'leads', 'accounts', 'channels', 'assistant', 'simulator', 'tasks', 'handoffs', 'pipeline', 'reports', 'audit', 'imports', 'team', 'businessLines', 'followUpSequences'],
  [ORGANIZATION_ROLE.admin]: ['home', 'closerQueue', 'closerSla', 'pipelineStages', 'inbox', 'leads', 'accounts', 'channels', 'assistant', 'simulator', 'tasks', 'handoffs', 'pipeline', 'reports', 'audit', 'imports', 'team', 'businessLines', 'followUpSequences'],
  [ORGANIZATION_ROLE.manager]: ['home', 'closerQueue', 'closerSla', 'pipelineStages', 'inbox', 'leads', 'accounts', 'channels', 'assistant', 'simulator', 'tasks', 'handoffs', 'pipeline', 'reports', 'audit', 'imports', 'team', 'businessLines', 'followUpSequences'],
  [ORGANIZATION_ROLE.closer]: ['home', 'closerQueue', 'tasks', 'inbox', 'leads', 'accounts', 'handoffs', 'pipeline', 'reports'],
  [ORGANIZATION_ROLE.bdr]: ['home', 'tasks', 'inbox', 'leads', 'accounts'],
  [ORGANIZATION_ROLE.sdr]: ['home', 'tasks', 'inbox', 'leads', 'accounts', 'handoffs'],
  [ORGANIZATION_ROLE.operations]: ['home', 'inbox', 'leads', 'accounts', 'channels', 'assistant', 'simulator', 'closerSla', 'audit', 'imports'],
  [ORGANIZATION_ROLE.analyst]: ['home', 'inbox', 'leads', 'accounts', 'reports'],
}
export const roleDefaultPages: Record<string, Page> = {
  [ORGANIZATION_ROLE.owner]: 'home', [ORGANIZATION_ROLE.admin]: 'home', [ORGANIZATION_ROLE.manager]: 'home',
  [ORGANIZATION_ROLE.closer]: 'closerQueue', [ORGANIZATION_ROLE.bdr]: 'leads', [ORGANIZATION_ROLE.sdr]: 'inbox',
  [ORGANIZATION_ROLE.operations]: 'channels', [ORGANIZATION_ROLE.analyst]: 'reports',
}
export const pageTranslationKeys: Record<Page, string> = {
  home: 'today', closerQueue: 'closerQueue', closerSla: 'closerSlaSettings', pipelineStages: 'pipelineStageSettings', inbox: 'inbox', leads: 'leads',
  accounts: 'accounts', channels: 'channels', assistant: 'assistantSettings', tasks: 'tasks', handoffs: 'handoffs',
  pipeline: 'pipeline', reports: 'funnelReport', audit: 'audit', imports: 'imports', team: 'team', businessLines: 'businessLines',
  followUpSequences: 'followUpSequences', simulator: 'assistantSimulator',
  profile: 'userProfile',
}
export const breadcrumbGroupKeys: Partial<Record<Page, string>> = {
  home: 'common.navGroups.daily', tasks: 'common.navGroups.daily', inbox: 'common.navGroups.customers', leads: 'common.navGroups.customers', accounts: 'common.navGroups.customers',
  closerQueue: 'common.navGroups.sales', handoffs: 'common.navGroups.sales', pipeline: 'common.navGroups.sales',
  pipelineStages: 'common.navGroups.configuration', channels: 'common.navGroups.configuration', assistant: 'common.navGroups.configuration', closerSla: 'common.navGroups.configuration', businessLines: 'common.navGroups.configuration', followUpSequences: 'common.navGroups.configuration',
  reports: 'common.navGroups.management', audit: 'common.navGroups.management', imports: 'common.navGroups.management', team: 'common.navGroups.management',
  simulator: 'common.navGroups.actions', profile: 'common.account',
}
