ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "agent_settings_prompt_length_check";--> statement-breakpoint
ALTER TABLE "assistant_profiles" DROP CONSTRAINT IF EXISTS "assistant_profiles_prompt_length_check";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_settings_prompt_length_check' AND conrelid = '"public"."agent_settings"'::regclass) THEN
    ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_prompt_length_check" CHECK (length("agent_settings"."system_prompt") <= 100000);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_profiles_prompt_length_check' AND conrelid = '"public"."assistant_profiles"'::regclass) THEN
    ALTER TABLE "assistant_profiles" ADD CONSTRAINT "assistant_profiles_prompt_length_check" CHECK (length("assistant_profiles"."system_prompt") <= 100000);
  END IF;
END $$;