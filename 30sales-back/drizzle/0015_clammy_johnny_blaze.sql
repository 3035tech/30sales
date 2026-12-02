ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "automation_mode" text DEFAULT 'assistant' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_automation_mode_check' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_automation_mode_check" CHECK ("conversations"."automation_mode" in ('assistant', 'human', 'paused'));
  END IF;
END $$;