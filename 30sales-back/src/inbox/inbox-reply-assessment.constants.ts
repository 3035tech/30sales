export const INBOX_REPLY_ASSESSMENT_EVENT = 'inbox.reply_assessment_requested' as const;
export const INBOX_REPLY_ASSESSMENT_MODEL = 'claude-haiku-5-5' as const;
export const INBOX_REPLY_ASSESSMENT_RULESET_VERSION = 'reply-wait-v2' as const;
export const INBOX_REPLY_ASSESSMENT_MANUAL_OVERRIDE_KEY = 'human-override' as const;
export const INBOX_REPLY_ASSESSMENT_QUOTA_ERROR = 'ANTHROPIC_QUOTA_EXHAUSTED' as const;
export const INBOX_REPLY_ASSESSMENT_OPAQUE_ATTACHMENT_ERROR = 'INBOX_REPLY_ASSESSMENT_OPAQUE_ATTACHMENTS' as const;
export const INBOX_REPLY_ASSESSMENT_QUOTA_RETRY_DELAY_MINUTES = 60;
export const INBOX_REPLY_ASSESSMENT_PENDING_GRACE_SECONDS = 120;
export const INBOX_REPLY_ASSESSMENT_OUTCOME = {
  pending: 'pending',
  needsReply: 'needs_reply',
  resolved: 'resolved',
  uncertain: 'uncertain',
  failed: 'failed',
} as const;
export const INBOX_REPLY_ASSESSMENT_OUTCOME_VALUES = Object.values(INBOX_REPLY_ASSESSMENT_OUTCOME);
export const INBOX_REPLY_ASSESSMENT_CONFIDENCE_VALUES = ['high', 'medium', 'low'] as const;
