ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "agent_settings_model_check";--> statement-breakpoint
ALTER TABLE "agent_settings" ADD COLUMN IF NOT EXISTS "transcribe_audio" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "transcript_text" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_settings_model_check' AND conrelid = '"public"."agent_settings"'::regclass) THEN
    ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_model_check" CHECK ("agent_settings"."model" in ('claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'));
  END IF;
END $$;