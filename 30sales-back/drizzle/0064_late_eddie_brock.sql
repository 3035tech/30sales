CREATE TABLE IF NOT EXISTS "platform_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text,
	"before_state" jsonb,
	"after_state" jsonb,
	"correlation_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_audit_events_actor_user_id_user_id_fk' AND conrelid = '"public"."platform_audit_events"'::regclass) THEN
    ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_audit_events_entity_time_idx" ON "platform_audit_events" USING btree ("entity_type","entity_id","occurred_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "platform_audit_events_actor_time_idx" ON "platform_audit_events" USING btree ("actor_user_id","occurred_at");