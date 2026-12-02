ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_target_check";--> statement-breakpoint
ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_type_check";--> statement-breakpoint
ALTER TABLE "user_notifications" ADD COLUMN IF NOT EXISTS "task_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_id_organization_unique' AND conrelid = '"public"."tasks"'::regclass) THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_id_organization_unique" UNIQUE("id","organization_id");
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_target_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_target_check" CHECK (num_nonnulls("user_notifications"."closer_event_id", "user_notifications"."conversation_id", "user_notifications"."task_id") = 1);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_type_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_type_check" CHECK ("user_notifications"."notification_type" in ('closer_event_sla_overdue', 'closer_event_sla_escalated', 'inbox_new_message', 'task_overdue'));
  END IF;
END $$;