export const ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH = 4_000_000
export const ASSISTANT_AGENT_TYPE = { firstContact: 'first_contact', followUp: 'follow_up', reply: 'reply' } as const
export const ASSISTANT_AGENT_TYPES = [ASSISTANT_AGENT_TYPE.firstContact, ASSISTANT_AGENT_TYPE.followUp, ASSISTANT_AGENT_TYPE.reply] as const
export const ASSISTANT_REPLY_CONTEXTS = ['inbound', 'prospecting', 'campaign', 'inbox_sales'] as const
export const ASSISTANT_CONVERSATION_ASSIST_MODES = ['summary', 'question'] as const
export const ASSISTANT_CONVERSATION_ASSIST_MODE = { summary: 'summary', question: 'question' } as const
export const ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH = 1200
export const ASSISTANT_CONVERSATION_ASSIST_ERROR = {
  historyEmpty: 'CONVERSATION_HISTORY_EMPTY',
  assistantUnavailable: 'ASSISTANT_NOT_AVAILABLE',
  conversationNotHandedOff: 'CONVERSATION_NOT_HANDED_OFF',
  conversationOwnerRequired: 'CONVERSATION_OWNER_REQUIRED',
  generationFailed: 'ASSISTANT_GENERATION_FAILED',
} as const
