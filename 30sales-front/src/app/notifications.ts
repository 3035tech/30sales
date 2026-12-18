import type { UserNotificationDto } from '../lib/api/contracts'
import { USER_NOTIFICATION_TYPE } from '../lib/api/notificationConstants'

export const notificationTitleKeys: Record<UserNotificationDto['notificationType'], string> = {
  closer_event_sla_overdue: 'closerSlaSettings.notifications.overdue',
  closer_event_sla_escalated: 'closerSlaSettings.notifications.escalated',
  inbox_new_message: 'systemNotifications.newMessage',
  handoff_requested: 'systemNotifications.handoffRequested',
  message_delivery_failed: 'systemNotifications.messageDeliveryFailed',
  task_overdue: 'systemNotifications.taskOverdue',
  task_reminder_1h: 'systemNotifications.taskReminderOneHour',
  task_reminder_30m: 'systemNotifications.taskReminderThirtyMinutes',
  task_reminder_1m: 'systemNotifications.taskReminderOneMinute',
  handoff_accepted: 'systemNotifications.handoffAccepted',
  handoff_returned: 'systemNotifications.handoffReturned',
  conversation_assigned: 'systemNotifications.conversationAssigned',
  opportunity_assigned: 'systemNotifications.opportunityAssigned',
  channel_disconnected: 'systemNotifications.channelDisconnected',
  media_download_failed: 'systemNotifications.mediaDownloadFailed',
  assistant_openai_quota_exhausted: 'systemNotifications.assistantOpenAiQuotaExhausted',
  assistant_anthropic_quota_exhausted: 'systemNotifications.assistantAnthropicQuotaExhausted',
  conversation_response_sla_overdue: 'systemNotifications.responseSlaOverdue',
  lead_no_response_10d: 'systemNotifications.leadNoResponse10d',
  opportunity_no_activity_14d: 'systemNotifications.opportunityNoActivity14d',
  opportunity_stage_stale_21d: 'systemNotifications.opportunityStageStale21d',
}
const errorNotificationTypes = new Set<UserNotificationDto['notificationType']>([
  USER_NOTIFICATION_TYPE.messageDeliveryFailed,
  USER_NOTIFICATION_TYPE.mediaDownloadFailed,
  USER_NOTIFICATION_TYPE.channelDisconnected,
  USER_NOTIFICATION_TYPE.assistantOpenAiQuotaExhausted,
  USER_NOTIFICATION_TYPE.assistantAnthropicQuotaExhausted,
  USER_NOTIFICATION_TYPE.conversationResponseSlaOverdue,
])
export const isErrorNotification = (type: UserNotificationDto['notificationType']) => errorNotificationTypes.has(type)
