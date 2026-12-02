ALTER TABLE "conversation_tag_links" ADD COLUMN IF NOT EXISTS "origin" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_tag_links" ADD COLUMN IF NOT EXISTS "provider_label_id" text;--> statement-breakpoint
ALTER TABLE "conversation_tag_links" ADD COLUMN IF NOT EXISTS "provider_sync_state" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_tag_links_origin_check' AND conrelid = '"public"."conversation_tag_links"'::regclass) THEN
    ALTER TABLE "conversation_tag_links" ADD CONSTRAINT "conversation_tag_links_origin_check" CHECK ("conversation_tag_links"."origin" in ('local', 'whatsapp', 'both'));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_tag_links_provider_sync_state_check' AND conrelid = '"public"."conversation_tag_links"'::regclass) THEN
    ALTER TABLE "conversation_tag_links" ADD CONSTRAINT "conversation_tag_links_provider_sync_state_check" CHECK ("conversation_tag_links"."provider_sync_state" in ('local', 'provider_accepted', 'provider_confirmed', 'failed'));
  END IF;
END $$;