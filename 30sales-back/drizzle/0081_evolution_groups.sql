ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "conversation_type" text DEFAULT 'direct' NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "display_name" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "provider_recipient_id" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_type_check' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_type_check" CHECK ("conversations"."conversation_type" in ('direct', 'group'));
  END IF;
END $$;