import { z } from 'zod';
import { ASSISTANT_AGENT_TYPE, ASSISTANT_AGENT_TYPES, ASSISTANT_OUTREACH_MODES, ASSISTANT_DAILY_FIRST_CONTACT_LIMIT_MAX, ASSISTANT_REPLY_CONTEXTS, ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH, ASSISTANT_CONVERSATION_ASSIST_MODES, ASSISTANT_CONVERSATION_ASSIST_MODE, ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH } from './agents.constants';
import { invalidAssistantMessageTemplateVariables } from './assistant-message-template';

export const assistConversationSchema = z.object({
  mode: z.enum(ASSISTANT_CONVERSATION_ASSIST_MODES),
  question: z.string().trim().min(1).max(ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH).optional(),
}).strict().superRefine((input, context) => {
  if (input.mode === ASSISTANT_CONVERSATION_ASSIST_MODE.question && !input.question) context.addIssue({ code: 'custom', path: ['question'], message: 'Enter a question for the assistant.' });
});
export type AssistConversationInputDto = z.infer<typeof assistConversationSchema>;

export const assistantProfileDirectionSchema = z.enum(['inbound', 'outbound']);
export const assistantProfileTypeSchema = z.enum(ASSISTANT_AGENT_TYPES);
export const assistantOutreachModeSchema = z.enum(ASSISTANT_OUTREACH_MODES);
const assistantModelSchema = z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
export const objectionEntrySchema = z.object({ trigger: z.string().trim().min(1).max(200), handling: z.string().trim().min(1).max(500) });
export const assistantProfileInputSchema = z.object({ businessLineId: z.string().uuid(), direction: assistantProfileDirectionSchema, agentType: assistantProfileTypeSchema.optional(), replyContext: z.enum(ASSISTANT_REPLY_CONTEXTS).default('inbound'), outreachMode: z.enum(ASSISTANT_OUTREACH_MODES).default('random'), name: z.string().trim().min(2).max(120), enabled: z.boolean(), model: assistantModelSchema, transcribeAudio: z.boolean(), systemPrompt: z.string().max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH), expectedUpdatedAt: z.string().datetime().optional(), objectionPlaybook: z.array(objectionEntrySchema).max(10).default([]), firstContactMessageVariants: z.array(z.string().trim().min(1).max(4096)).max(2).default([]), outreachWindowStart: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).default('09:00'), outreachWindowEnd: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).default('17:00'), outreachTimeZone: z.string().min(1).max(100).default('America/Sao_Paulo'), outreachDailyFirstContactLimit: z.number().int().min(1).max(ASSISTANT_DAILY_FIRST_CONTACT_LIMIT_MAX).default(60), outreachAllowSaturday: z.boolean().default(false), outreachAllowSunday: z.boolean().default(false), outreachRespectHolidayCalendar: z.boolean().default(true) }).strict().superRefine((input, context) => {
  if (input.outreachWindowStart >= input.outreachWindowEnd) context.addIssue({ code: 'custom', path: ['outreachWindowEnd'], message: 'The end time must be after the start time.' });
  const agentType = input.agentType ?? (input.direction === 'outbound' ? ASSISTANT_AGENT_TYPE.firstContact : ASSISTANT_AGENT_TYPE.reply);
  if (agentType === 'reply' && input.direction !== 'inbound' || agentType !== 'reply' && input.direction !== 'outbound') context.addIssue({ code: 'custom', path: ['agentType'], message: 'Choose a conversation direction compatible with this agent type.' });
  if (agentType !== ASSISTANT_AGENT_TYPE.reply && input.replyContext !== 'inbound') context.addIssue({ code: 'custom', path: ['replyContext'], message: 'Reply context is only available for reply agents.' });
  if (input.enabled && agentType === ASSISTANT_AGENT_TYPE.firstContact && input.outreachMode === 'random' && input.firstContactMessageVariants.length === 0) context.addIssue({ code: 'custom', path: ['firstContactMessageVariants'], message: 'Add at least one first-contact message before enabling random prospecting.' });
  try { new Intl.DateTimeFormat('en', { timeZone: input.outreachTimeZone }); } catch { context.addIssue({ code: 'custom', path: ['outreachTimeZone'], message: 'Enter a valid time zone.' }); }
  if (input.enabled && agentType !== ASSISTANT_AGENT_TYPE.firstContact && input.systemPrompt.trim().length < 100) context.addIssue({ code: 'custom', path: ['systemPrompt'], message: 'Add at least 100 characters of instructions before enabling this profile.' });
  input.firstContactMessageVariants.forEach((template, index) => {
    if (invalidAssistantMessageTemplateVariables(template).length > 0) context.addIssue({ code: 'custom', path: ['firstContactMessageVariants', index], message: 'Use only supported first-contact message variables.' });
  });
});
export type AssistantProfileInputDto = z.infer<typeof assistantProfileInputSchema>;
export const assistantProfilePreviewInputSchema = z.object({ businessLineId: z.string().uuid(), direction: assistantProfileDirectionSchema, locale: z.enum(['pt-BR', 'en']), model: assistantModelSchema, systemPrompt: z.string().trim().min(100).max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH) }).strict();
export type AssistantProfilePreviewInputDto = z.infer<typeof assistantProfilePreviewInputSchema>;
export const assistantSimulationInputSchema = z.object({
  businessLineId: z.string().uuid(),
  action: z.enum(['reply', 'evaluate']),
  locale: z.enum(['pt-BR', 'en']).default('pt-BR'),
  model: assistantModelSchema,
  systemPrompt: z.string().trim().min(100).max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH),
  observations: z.string().trim().max(4000).default(''),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(16000) }).strict()).min(1).max(80),
}).strict();
export type AssistantSimulationInputDto = z.infer<typeof assistantSimulationInputSchema>;
export const assistantSimulationEvaluationSchema = z.object({
  overallRating: z.enum(['strong', 'mixed', 'needs_work']),
  summary: z.string().trim().min(1),
  strengths: z.array(z.string().trim().min(1)).max(6),
  improvements: z.array(z.object({ issue: z.string().trim().min(1), evidence: z.string().trim().min(1), recommendation: z.string().trim().min(1) }).strict()).max(8),
  suggestedReplies: z.array(z.object({ leadMessage: z.string().trim().min(1), originalReply: z.string().trim().min(1), suggestedReply: z.string().trim().min(1), reason: z.string().trim().min(1) }).strict()).max(6),
  observationAssessment: z.string().trim().min(1),
  promptChanges: z.array(z.object({ title: z.string().trim().min(1), evidence: z.string().trim().min(1), instruction: z.string().trim().min(1) }).strict()).max(5),
}).strict();
export type AssistantSimulationEvaluationDto = z.infer<typeof assistantSimulationEvaluationSchema>;
export const assistantSimulationSessionInputSchema = z.object({
  businessLineId: z.string().uuid(),
  assistantProfileId: z.string().uuid(),
  state: z.object({
    title: z.string().trim().min(1).max(120),
    opening: z.string().max(16000),
    createdAt: z.string().datetime(),
    messages: z.array(z.object({ id: z.string().uuid(), role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(16000) }).strict()).min(1).max(80),
    observations: z.string().max(4000),
    evaluation: assistantSimulationEvaluationSchema.optional(),
    evaluationMessageCount: z.number().int().min(1).max(80).optional(),
    evaluationObservations: z.string().max(4000).optional(),
    approvedPromptChanges: z.array(z.number().int().min(0).max(4)).max(5),
    promptRevision: z.object({ previousPrompt: z.string().max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH), appliedUpdatedAt: z.string().datetime() }).strict().optional(),
  }).strict(),
}).strict();
export type AssistantSimulationSessionInputDto = z.infer<typeof assistantSimulationSessionInputSchema>;
export class AssistantSimulationSessionDto {
  constructor(readonly id: string, readonly businessLineId: string, readonly assistantProfileId: string, readonly state: AssistantSimulationSessionInputDto['state'], readonly createdAt: string, readonly updatedAt: string) {}
}
export class AssistantProfileDto {
  readonly availableModels = [
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'Anthropic' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'Anthropic' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'Anthropic' },
  ];
  constructor(readonly id: string, readonly businessLineId: string, readonly direction: 'inbound' | 'outbound', readonly name: string, readonly enabled: boolean, readonly model: string, readonly transcribeAudio: boolean, readonly systemPrompt: string, readonly updatedAt: string, readonly outreachWindowStart = '09:00', readonly outreachWindowEnd = '17:00', readonly outreachTimeZone = 'America/Sao_Paulo', readonly outreachDailyFirstContactLimit = 60, readonly outreachAllowSaturday = false, readonly outreachAllowSunday = false, readonly outreachRespectHolidayCalendar = true, readonly agentType: (typeof ASSISTANT_AGENT_TYPES)[number] = direction === 'outbound' ? ASSISTANT_AGENT_TYPE.firstContact : ASSISTANT_AGENT_TYPE.reply, readonly firstContactMessageVariants: string[] = [], readonly replyContext: (typeof ASSISTANT_REPLY_CONTEXTS)[number] = 'inbound', readonly outreachMode: (typeof ASSISTANT_OUTREACH_MODES)[number] = 'campaign', readonly objectionPlaybook: Array<{ trigger: string; handling: string }> = []) {}
}
export class AssistantProfileRepositoryDto { constructor(readonly organizationId: string, readonly userId: string, readonly input: AssistantProfileInputDto, readonly profileId: string | null = null, readonly correlationId: string | null = null) {} }

export const assistantSettingsInputSchema = z.object({
  businessLineId: z.string().uuid().nullable().optional(),
  enabled: z.boolean(),
  model: z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']),
  transcribeAudio: z.boolean(),
  systemPrompt: z.string().max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH),
}).strict().superRefine((input, context) => {
  if (input.enabled && input.systemPrompt.trim().length < 100) context.addIssue({ code: 'custom', path: ['systemPrompt'], message: 'Add at least 100 characters of instructions before enabling Assistant.' });
});
export const assistantBusinessLineIdSchema = z.string().uuid().optional();
export type AssistantSettingsInputDto = z.infer<typeof assistantSettingsInputSchema>;

export class AssistantSettingsDto {
  readonly availableModels = [
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'Anthropic' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', provider: 'Anthropic' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'Anthropic' },
  ];
  constructor(readonly enabled: boolean, readonly model: string, readonly transcribeAudio: boolean, readonly systemPrompt: string, readonly updatedAt: string | null, readonly runtimeAvailable = false, readonly transcriptionAvailable = false, readonly businessLineId: string | null = null, readonly businessLineName: string | null = null, readonly inherited = false) {}
}

export class AssistantSettingsRepositoryDto {
  constructor(readonly organizationId: string, readonly userId: string, readonly input: AssistantSettingsInputDto, readonly businessLineId: string | null = input.businessLineId ?? null, readonly correlationId: string | null = null) {}
}
