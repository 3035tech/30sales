import { z } from 'zod';
import { ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH, ASSISTANT_CONVERSATION_ASSIST_MODES, ASSISTANT_CONVERSATION_ASSIST_MODE, ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH } from './agents.constants';

export const assistConversationSchema = z.object({
  mode: z.enum(ASSISTANT_CONVERSATION_ASSIST_MODES),
  question: z.string().trim().min(1).max(ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH).optional(),
}).strict().superRefine((input, context) => {
  if (input.mode === ASSISTANT_CONVERSATION_ASSIST_MODE.question && !input.question) context.addIssue({ code: 'custom', path: ['question'], message: 'Enter a question for the assistant.' });
});
export type AssistConversationInputDto = z.infer<typeof assistConversationSchema>;

export const assistantProfileDirectionSchema = z.enum(['inbound', 'outbound']);
const assistantModelSchema = z.enum(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
export const assistantProfileInputSchema = z.object({ businessLineId: z.string().uuid(), direction: assistantProfileDirectionSchema, name: z.string().trim().min(2).max(120), enabled: z.boolean(), model: assistantModelSchema, transcribeAudio: z.boolean(), systemPrompt: z.string().max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH), outreachWindowStart: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).default('09:00'), outreachWindowEnd: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).default('17:00'), outreachTimeZone: z.string().min(1).max(100).default('America/Sao_Paulo'), outreachDailyFirstContactLimit: z.number().int().min(1).default(60), outreachAllowSaturday: z.boolean().default(false), outreachAllowSunday: z.boolean().default(false), outreachRespectHolidayCalendar: z.boolean().default(true) }).strict().superRefine((input, context) => {
  if (input.outreachWindowStart >= input.outreachWindowEnd) context.addIssue({ code: 'custom', path: ['outreachWindowEnd'], message: 'The end time must be after the start time.' });
  try { new Intl.DateTimeFormat('en', { timeZone: input.outreachTimeZone }); } catch { context.addIssue({ code: 'custom', path: ['outreachTimeZone'], message: 'Enter a valid time zone.' }); }
  if (input.enabled && input.systemPrompt.trim().length < 100) context.addIssue({ code: 'custom', path: ['systemPrompt'], message: 'Add at least 100 characters of instructions before enabling this profile.' });
});
export type AssistantProfileInputDto = z.infer<typeof assistantProfileInputSchema>;
export const assistantProfilePreviewInputSchema = z.object({ businessLineId: z.string().uuid(), direction: assistantProfileDirectionSchema, locale: z.enum(['pt-BR', 'en']), model: assistantModelSchema, systemPrompt: z.string().trim().min(100).max(ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH) }).strict();
export type AssistantProfilePreviewInputDto = z.infer<typeof assistantProfilePreviewInputSchema>;
export class AssistantProfileDto {
  readonly availableModels = [
    { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', provider: 'Anthropic' },
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5', provider: 'Anthropic' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5', provider: 'Anthropic' },
  ];
  constructor(readonly id: string, readonly businessLineId: string, readonly direction: 'inbound' | 'outbound', readonly name: string, readonly enabled: boolean, readonly model: string, readonly transcribeAudio: boolean, readonly systemPrompt: string, readonly updatedAt: string, readonly outreachWindowStart = '09:00', readonly outreachWindowEnd = '17:00', readonly outreachTimeZone = 'America/Sao_Paulo', readonly outreachDailyFirstContactLimit = 60, readonly outreachAllowSaturday = false, readonly outreachAllowSunday = false, readonly outreachRespectHolidayCalendar = true) {}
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
    { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5', provider: 'Anthropic' },
    { id: 'claude-opus-5-5', name: 'Claude Opus 5', provider: 'Anthropic' },
  ];
  constructor(readonly enabled: boolean, readonly model: string, readonly transcribeAudio: boolean, readonly systemPrompt: string, readonly updatedAt: string | null, readonly runtimeAvailable = false, readonly transcriptionAvailable = false, readonly businessLineId: string | null = null, readonly businessLineName: string | null = null, readonly inherited = false) {}
}

export class AssistantSettingsRepositoryDto {
  constructor(readonly organizationId: string, readonly userId: string, readonly input: AssistantSettingsInputDto, readonly businessLineId: string | null = input.businessLineId ?? null, readonly correlationId: string | null = null) {}
}
