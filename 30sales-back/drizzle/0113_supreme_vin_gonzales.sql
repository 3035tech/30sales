ALTER TABLE "campaign_drafts" ADD COLUMN IF NOT EXISTS "allow_saturday" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_drafts" ADD COLUMN IF NOT EXISTS "allow_sunday" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "campaign_drafts" ADD COLUMN IF NOT EXISTS "respect_holiday_calendar" boolean DEFAULT true NOT NULL;
