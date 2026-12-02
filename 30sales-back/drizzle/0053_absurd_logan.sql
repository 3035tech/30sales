ALTER TYPE "public"."campaign_draft_status" ADD VALUE IF NOT EXISTS 'active';--> statement-breakpoint
ALTER TYPE "public"."campaign_draft_status" ADD VALUE IF NOT EXISTS 'completed';--> statement-breakpoint
ALTER TYPE "public"."campaign_draft_status" ADD VALUE IF NOT EXISTS 'paused';--> statement-breakpoint
ALTER TABLE "campaign_drafts" ADD COLUMN IF NOT EXISTS "opening_message" text DEFAULT 'Olá! Tudo bem? Gostaria de conversar com você.' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'campaign_drafts_opening_message_length_check' AND conrelid = '"public"."campaign_drafts"'::regclass) THEN
    ALTER TABLE "campaign_drafts" ADD CONSTRAINT "campaign_drafts_opening_message_length_check" CHECK (length("campaign_drafts"."opening_message") between 1 and 4096);
  END IF;
END $$;