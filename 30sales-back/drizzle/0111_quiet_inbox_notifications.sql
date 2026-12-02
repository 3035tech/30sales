ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_type_check";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_type_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_type_check" CHECK ("notification_type" in ('closer_event_sla_overdue', 'closer_event_sla_escalated', 'inbox_new_message', 'handoff_requested', 'task_overdue', 'handoff_accepted', 'handoff_returned', 'conversation_assigned', 'opportunity_assigned', 'channel_disconnected', 'message_delivery_failed', 'media_download_failed', 'assistant_openai_quota_exhausted', 'assistant_anthropic_quota_exhausted'));
  END IF;
END $$;
