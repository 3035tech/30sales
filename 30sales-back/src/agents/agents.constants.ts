export const ASSISTANT_CONVERSATION_ASSIST_MODES = ['summary', 'question'] as const;
export const ASSISTANT_CONVERSATION_ASSIST_MODE = { summary: 'summary', question: 'question' } as const;
export const ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH = 1200;
// Character cap protects HTTP/storage resources; the effective prompt limit is token based.
export const ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH = 4_000_000;
// Anthropic models expose a 1M-token context window. Reserve 100k tokens for conversation,
// runtime instructions, tool schema, and output so an accepted prompt remains usable.
export const ASSISTANT_SYSTEM_PROMPT_MAX_TOKENS = 900_000;
export const ASSISTANT_DAILY_FIRST_CONTACT_LIMIT_MAX = 2_147_483_647;
export const ASSISTANT_CONTEXT_MAX_MESSAGES = 60;
export const ASSISTANT_CONTEXT_MAX_MESSAGE_LENGTH = 4_000;
export const ASSISTANT_CONTEXT_MAX_TOTAL_MESSAGE_LENGTH = 40_000;
export const ASSISTANT_CONTEXT_SYNTHETIC_MESSAGE_RESERVE = 512;
export const ASSISTANT_SUMMARY_CHUNK_MAX_MESSAGES = 24;
export const ASSISTANT_SUMMARY_CHUNK_MAX_CHARS = 30_000;
export const ASSISTANT_SUMMARY_MESSAGE_SEGMENT_LENGTH = 3_500;
export const ASSISTANT_MANUAL_ACTION = { replyDrafted: 'assistant.manual_reply_drafted', conversationConsulted: 'assistant.conversation_consulted', profilePreviewed: 'assistant.profile_previewed', opportunityBriefed: 'assistant.opportunity_briefed' } as const;
export const ASSISTANT_MANUAL_CONVERSATION_MODES = ['human', 'paused'] as const;
export const ASSISTANT_MANUAL_CONVERSATION_STATUSES = ['open', 'pending'] as const;
export const ASSISTANT_AGENT_TYPE = { firstContact: 'first_contact', followUp: 'follow_up', reply: 'reply' } as const;
export const ASSISTANT_AGENT_TYPES = [ASSISTANT_AGENT_TYPE.firstContact, ASSISTANT_AGENT_TYPE.followUp, ASSISTANT_AGENT_TYPE.reply] as const;
export const ASSISTANT_OUTREACH_MODES = ['campaign', 'random'] as const;
export const ASSISTANT_REPLY_CONTEXT = { inbound: 'inbound', prospecting: 'prospecting', campaign: 'campaign', inboxSales: 'inbox_sales' } as const;
export const ASSISTANT_REPLY_CONTEXTS = [ASSISTANT_REPLY_CONTEXT.inbound, ASSISTANT_REPLY_CONTEXT.prospecting, ASSISTANT_REPLY_CONTEXT.campaign, ASSISTANT_REPLY_CONTEXT.inboxSales] as const;
