ALTER TABLE "google_meet_links" ADD COLUMN "calendar_event_id" text;--> statement-breakpoint
ALTER TABLE "google_meet_links" ADD COLUMN "scheduled_start_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "google_meet_links" ADD COLUMN "scheduled_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "google_meet_links" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "google_meet_links" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
ALTER TABLE "google_meet_links" ADD CONSTRAINT "google_meet_links_org_creator_idempotency_unique" UNIQUE("organization_id","created_by_user_id","idempotency_key");