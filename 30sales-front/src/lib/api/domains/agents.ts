import { request } from '../request';
import { apiRequest } from '../client';
import { z } from 'zod';
import { assistantProfilePreviewSchema, assistantProfileSchema, assistantSettingsSchema, assistantSimulationEvaluationSchema, assistantSimulationSessionSchema } from '../contracts';
import { ASSISTANT_CONVERSATION_ASSIST_MODES } from '../../agentConstants';


export const agentsApi = {
    simulateAssistantConversation: (input: { businessLineId: string; action: 'reply' | 'evaluate'; locale: 'pt-BR' | 'en'; model: string; systemPrompt: string; observations?: string; messages: Array<{ role: 'user' | 'assistant'; content: string }> }) => request('/api/v1/agents/assistant/simulator', z.discriminatedUnion('action', [z.object({ action: z.literal('reply'), text: z.string().min(1) }), z.object({ action: z.literal('evaluate'), evaluation: assistantSimulationEvaluationSchema })]), { method: 'POST', body: JSON.stringify(input) }),
    listSimulatorSessions: (businessLineId: string) => request(`/api/v1/agents/assistant/simulator/sessions?businessLineId=${encodeURIComponent(businessLineId)}`, z.array(assistantSimulationSessionSchema)),
    saveSimulatorSession: (id: string, input: { businessLineId: string; assistantProfileId: string; state: z.infer<typeof assistantSimulationSessionSchema>['state'] }) => request(`/api/v1/agents/assistant/simulator/sessions/${encodeURIComponent(id)}`, assistantSimulationSessionSchema, { method: 'PUT', body: JSON.stringify(input) }),
    deleteSimulatorSession: (id: string) => request(`/api/v1/agents/assistant/simulator/sessions/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), { method: 'DELETE' }),
    transcribeSimulatorAudio: async (file: File) => {
      const form = new FormData(); form.append('file', file);
      const response = await apiRequest('/api/v1/agents/assistant/simulator/audio-transcription', { method: 'POST', body: form, headers: { accept: 'application/json' } });
      const payload: unknown = await response.json().catch(() => null);
      const schema = z.object({ text: z.string().min(1) });
      if (!response.ok) { const error = z.object({ code: z.string().optional(), message: z.string().optional() }).passthrough().safeParse(payload); throw new Error(error.success ? error.data.message ?? 'Audio transcription failed.' : 'Audio transcription failed.'); }
      const parsed = schema.safeParse(payload); if (!parsed.success) throw new Error('The server returned an unexpected transcription result.'); return parsed.data;
    },
    draftConversationReply: (conversationId: string) => request(`/api/v1/agents/assistant/conversations/${encodeURIComponent(conversationId)}/reply-draft`, z.object({ draftText: z.string().min(1) }), { method: 'POST' }),
    assistConversation: (conversationId: string, input: { mode: (typeof ASSISTANT_CONVERSATION_ASSIST_MODES)[number]; question?: string }) => request(`/api/v1/agents/assistant/conversations/${encodeURIComponent(conversationId)}/assist`, z.object({ answerText: z.string().min(1), summary: z.string().min(1), confirmedFacts: z.array(z.string()), factEvidence: z.array(z.object({ fact: z.string(), evidence: z.array(z.object({ messageId: z.string().uuid(), quote: z.string() })) })), unknowns: z.array(z.string()), nextStep: z.string().min(1) }), { method: 'POST', body: JSON.stringify(input) }),
    getAssistantSettings: (businessLineId?: string) => request(`/api/v1/agents/assistant${businessLineId ? `?businessLineId=${encodeURIComponent(businessLineId)}` : ''}`, assistantSettingsSchema),
    saveAssistantSettings: (input: { businessLineId: string | null; enabled: boolean; model: string; transcribeAudio: boolean; systemPrompt: string }) => request('/api/v1/agents/assistant', assistantSettingsSchema, { method: 'PUT', body: JSON.stringify(input) }),
    resetBusinessLineSettings: (businessLineId: string) => request(`/api/v1/agents/assistant?businessLineId=${encodeURIComponent(businessLineId)}`, assistantSettingsSchema, { method: 'DELETE' }),
    listAssistantProfiles: (businessLineId: string) => request(`/api/v1/agents/profiles?businessLineId=${encodeURIComponent(businessLineId)}`, z.array(assistantProfileSchema)),
    previewAssistantProfile: (input: { businessLineId: string; direction: 'inbound' | 'outbound'; locale: 'pt-BR' | 'en'; model: string; systemPrompt: string }) => request('/api/v1/agents/profiles/preview', assistantProfilePreviewSchema, { method: 'POST', body: JSON.stringify(input) }),
    createAssistantProfile: (input: { businessLineId: string; direction: 'inbound' | 'outbound'; agentType: 'first_contact' | 'follow_up' | 'reply'; replyContext: 'inbound' | 'prospecting' | 'campaign' | 'inbox_sales'; name: string; enabled: boolean; model: string; transcribeAudio: boolean; systemPrompt: string; firstContactMessageVariants: string[]; outreachMode: 'campaign' | 'random' }) => request('/api/v1/agents/profiles', assistantProfileSchema, { method: 'POST', body: JSON.stringify(input) }),
    updateAssistantProfile: (id: string, input: { businessLineId: string; direction: 'inbound' | 'outbound'; agentType: 'first_contact' | 'follow_up' | 'reply'; replyContext: 'inbound' | 'prospecting' | 'campaign' | 'inbox_sales'; name: string; enabled: boolean; model: string; transcribeAudio: boolean; systemPrompt: string; expectedUpdatedAt?: string; firstContactMessageVariants: string[]; objectionPlaybook: Array<{ trigger: string; handling: string }>; outreachMode: 'campaign' | 'random'; outreachWindowStart: string; outreachWindowEnd: string; outreachTimeZone: string; outreachDailyFirstContactLimit: number; outreachAllowSaturday: boolean; outreachAllowSunday: boolean; outreachRespectHolidayCalendar: boolean }) => request(`/api/v1/agents/profiles/${encodeURIComponent(id)}`, assistantProfileSchema, { method: 'PATCH', body: JSON.stringify(input) }),
    deleteAssistantProfile: (id: string) => request(`/api/v1/agents/profiles/${encodeURIComponent(id)}`, z.object({ deleted: z.literal(true) }), { method: 'DELETE' }),
    generateOpportunityBriefing: (opportunityId: string) => request(`/api/v1/agents/assistant/opportunities/${encodeURIComponent(opportunityId)}/briefing`, z.object({ briefingText: z.string() }), { method: 'POST' }),
  };
