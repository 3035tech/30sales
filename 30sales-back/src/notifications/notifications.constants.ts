export const USER_NOTIFICATION_TYPE = {
  closerEventSlaOverdue: 'closer_event_sla_overdue',
  closerEventSlaEscalated: 'closer_event_sla_escalated',
  inboxNewMessage: 'inbox_new_message',
  handoffRequested: 'handoff_requested',
  messageDeliveryFailed: 'message_delivery_failed',
  taskOverdue: 'task_overdue',
  taskReminderOneHour: 'task_reminder_1h',
  taskReminderThirtyMinutes: 'task_reminder_30m',
  taskReminderOneMinute: 'task_reminder_1m',
  handoffAccepted: 'handoff_accepted',
  handoffReturned: 'handoff_returned',
  conversationAssigned: 'conversation_assigned',
  opportunityAssigned: 'opportunity_assigned',
  channelDisconnected: 'channel_disconnected',
  mediaDownloadFailed: 'media_download_failed',
  assistantOpenAiQuotaExhausted: 'assistant_openai_quota_exhausted',
  assistantAnthropicQuotaExhausted: 'assistant_anthropic_quota_exhausted',
  conversationResponseSlaOverdue: 'conversation_response_sla_overdue',
} as const;

export const USER_NOTIFICATION_TYPES = Object.values(USER_NOTIFICATION_TYPE);
