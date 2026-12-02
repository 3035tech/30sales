ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_type_check";--> statement-breakpoint
ALTER TABLE "user_notifications" ALTER COLUMN "closer_event_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user_notifications" ADD COLUMN IF NOT EXISTS "conversation_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_conversation_tenant_fk' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_conversation_tenant_fk" FOREIGN KEY ("conversation_id","organization_id") REFERENCES "public"."conversations"("id","organization_id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_target_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_target_check" CHECK (("user_notifications"."closer_event_id" is null) <> ("user_notifications"."conversation_id" is null));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_type_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_type_check" CHECK ("user_notifications"."notification_type" in ('closer_event_sla_overdue', 'closer_event_sla_escalated', 'inbox_new_message'));
  END IF;
END $$;