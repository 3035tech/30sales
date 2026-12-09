export const INBOX_ACTIVE_CONVERSATION_STATUSES = ['open', 'pending', 'snoozed'] as const;
export const INBOX_TYPING_PRESENCE = { composing: 'composing', paused: 'paused' } as const;
export const INBOX_COMMAND_RESULT = { notFound: 'not_found' } as const;
export const INBOX_CONTACT_RECONCILIATION_RESULT = { notFound: 'not_found', missingContact: 'missing_contact', invalidPhone: 'invalid_phone', notOwner: 'not_owner', contactSharedAcrossLines: 'contact_shared_across_lines', changedConcurrently: 'changed_concurrently' } as const;
export const INBOX_CONTACT_RECONCILIATION_AUDIT_ACTION = 'conversation.contact_reconciled' as const;
export const INBOX_MESSAGE_HIDDEN_AUDIT_ACTION = 'conversation.message_hidden_for_user' as const;
export const INBOX_CONTACT_RECONCILIATION_ERROR_CODE = { notFound: 'CONVERSATION_OR_LEAD_NOT_FOUND', missingContact: 'CONVERSATION_CONTACT_MISSING', invalidPhone: 'INVALID_CONTACT_PHONE', ownerRequired: 'CONVERSATION_OWNER_REQUIRED', contactSharedAcrossLines: 'CONTACT_SHARED_ACROSS_BUSINESS_LINES', changedConcurrently: 'CONTACT_RECONCILIATION_CONFLICT' } as const;
export const INBOX_MESSAGE_SEARCH_CONFIGURATION = 'portuguese' as const;
export const INBOX_REPLY_SNIPPET_CATEGORY_VALUES = ['general', 'presentation', 'qualification', 'pricing', 'scheduling', 'follow_up'] as const;
export const INBOX_REPLY_SNIPPET_CATEGORY = {
  general: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[0],
  presentation: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[1],
  qualification: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[2],
  pricing: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[3],
  scheduling: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[4],
  followUp: INBOX_REPLY_SNIPPET_CATEGORY_VALUES[5],
} as const;
export const INBOX_DATABASE_UNIQUE_VIOLATION_CODE = '23505';
export const INBOX_REPLY_SNIPPET_AUDIT = { created: 'inbox.reply_snippet.created', updated: 'inbox.reply_snippet.updated', deleted: 'inbox.reply_snippet.deleted', entityType: 'inbox_reply_snippet' } as const;
export const INBOX_REPLY_SNIPPET_ERROR_CODE = { titleAlreadyExists: 'INBOX_REPLY_SNIPPET_TITLE_ALREADY_EXISTS' } as const;
export const INBOX_REPLY_SNIPPET_ERROR_CODES = { listNotFound: 'INBOX_REPLY_SNIPPETS_NOT_FOUND', managementForbidden: 'INBOX_REPLY_SNIPPET_MANAGEMENT_FORBIDDEN', notFound: 'INBOX_REPLY_SNIPPET_NOT_FOUND', businessLineNotFound: 'BUSINESS_LINE_NOT_FOUND' } as const;
