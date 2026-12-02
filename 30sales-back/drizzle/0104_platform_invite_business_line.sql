CREATE TABLE IF NOT EXISTS "platform_invitation_business_line_assignments" (
	"organization_id" uuid NOT NULL,
	"invitation_id" uuid NOT NULL,
	"business_line_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_invitation_business_line_assignments_pk" PRIMARY KEY("invitation_id")
);
--> statement-breakpoint
ALTER TABLE "user_notifications" DROP CONSTRAINT IF EXISTS "user_notifications_type_check";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_invitation_business_line_assignments_invitation_id_invitation_id_fk' AND conrelid = '"public"."platform_invitation_business_line_assignments"'::regclass) THEN
    ALTER TABLE "platform_invitation_business_line_assignments" ADD CONSTRAINT "platform_invitation_business_line_assignments_invitation_id_invitation_id_fk" FOREIGN KEY ("invitation_id") REFERENCES "auth"."invitation"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_invitation_business_line_assignments_created_by_user_id_user_id_fk' AND conrelid = '"public"."platform_invitation_business_line_assignments"'::regclass) THEN
    ALTER TABLE "platform_invitation_business_line_assignments" ADD CONSTRAINT "platform_invitation_business_line_assignments_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_invitation_business_line_assignments_line_tenant_fk' AND conrelid = '"public"."platform_invitation_business_line_assignments"'::regclass) THEN
    ALTER TABLE "platform_invitation_business_line_assignments" ADD CONSTRAINT "platform_invitation_business_line_assignments_line_tenant_fk" FOREIGN KEY ("organization_id","business_line_id") REFERENCES "public"."business_lines"("organization_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_invitation_business_line_assignments_org_line_idx" ON "platform_invitation_business_line_assignments" USING btree ("organization_id","business_line_id");--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_type_check' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_type_check" CHECK ("user_notifications"."notification_type" in ('closer_event_sla_overdue', 'closer_event_sla_escalated', 'inbox_new_message', 'task_overdue', 'handoff_accepted', 'handoff_returned', 'conversation_assigned', 'opportunity_assigned', 'channel_disconnected', 'message_delivery_failed', 'media_download_failed', 'assistant_openai_quota_exhausted', 'assistant_anthropic_quota_exhausted'));
  END IF;
END $$;