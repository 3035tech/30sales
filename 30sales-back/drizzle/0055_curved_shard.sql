ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_target_check";--> statement-breakpoint
ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_type_check";--> statement-breakpoint
ALTER TABLE "user_notifications" ADD COLUMN IF NOT EXISTS "channel_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_channel_tenant_fk' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_channel_tenant_fk" FOREIGN KEY ("channel_id","organization_id") REFERENCES "public"."messaging_channels"("id","organization_id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_target_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_target_check" CHECK (num_nonnulls("user_notifications"."closer_event_id", "user_notifications"."conversation_id", "user_notifications"."task_id", "user_notifications"."handoff_id", "user_notifications"."opportunity_id", "user_notifications"."channel_id") = 1);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_type_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_type_check" CHECK ("user_notifications"."notification_type" in ('closer_event_sla_overdue', 'closer_event_sla_escalated', 'inbox_new_message', 'task_overdue', 'handoff_accepted', 'handoff_returned', 'conversation_assigned', 'opportunity_assigned', 'channel_disconnected'));
  END IF;
END $$;