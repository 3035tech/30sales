export const ASSISTANT_SYSTEM_PROMPT_MAX_LENGTH = 100_000
export const ASSISTANT_AGENT_TYPE = { firstContact: 'first_contact', followUp: 'follow_up', reply: 'reply' } as const
export const ASSISTANT_AGENT_TYPES = [ASSISTANT_AGENT_TYPE.firstContact, ASSISTANT_AGENT_TYPE.followUp, ASSISTANT_AGENT_TYPE.reply] as const
export const ASSISTANT_CONVERSATION_ASSIST_MODES = ['summary', 'question'] as const
export const ASSISTANT_CONVERSATION_ASSIST_MODE = { summary: 'summary', question: 'question' } as const
export const ASSISTANT_CONVERSATION_ASSIST_MAX_QUESTION_LENGTH = 1200
