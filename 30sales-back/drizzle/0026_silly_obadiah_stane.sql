ALTER TABLE "closer_event_sla_policies" ADD COLUMN IF NOT EXISTS "escalate_to_managers" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "closer_events" ADD COLUMN IF NOT EXISTS "sla_notified_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'closer_events_id_organization_unique' AND conrelid = '"public"."closer_events"'::regclass) THEN
    ALTER TABLE "closer_events" ADD CONSTRAINT "closer_events_id_organization_unique" UNIQUE("id","organization_id");
  END IF;
END $$;