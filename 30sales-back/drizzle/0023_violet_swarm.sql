ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "agent_settings_model_check";--> statement-breakpoint
ALTER TABLE "agent_settings" ALTER COLUMN "model" SET DEFAULT 'claude-haiku-5-5';--> statement-breakpoint
UPDATE "agent_settings" SET "model" = 'claude-haiku-5-5' WHERE "model" = 'claude-haiku-4-5-20251001';--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_settings_model_check' AND conrelid = '"public"."agent_settings"'::regclass) THEN
    ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_model_check" CHECK ("agent_settings"."model" in ('claude-haiku-5-5'));
  END IF;
END $$;
