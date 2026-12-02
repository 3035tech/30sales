DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'assistant_run_operation' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."assistant_run_operation" AS ENUM('reply_generation', 'audio_transcription');
  END IF;
END $$;--> statement-breakpoint
ALTER TYPE "public"."assistant_run_provider" ADD VALUE IF NOT EXISTS 'openai';--> statement-breakpoint
ALTER TABLE "assistant_runs" DROP CONSTRAINT IF EXISTS "assistant_runs_org_event_attempt_unique";--> statement-breakpoint
ALTER TABLE "assistant_runs" DROP CONSTRAINT IF EXISTS "assistant_runs_prompt_hash_check";--> statement-breakpoint
ALTER TABLE "assistant_runs" ALTER COLUMN "prompt_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD COLUMN IF NOT EXISTS "operation" "assistant_run_operation" DEFAULT 'reply_generation' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD COLUMN IF NOT EXISTS "audio_duration_ms" integer;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD COLUMN IF NOT EXISTS "audio_size_bytes" integer;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD COLUMN IF NOT EXISTS "pricing_version" text DEFAULT '2026-11-16' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_runs" ADD COLUMN IF NOT EXISTS "estimated_cost_usd" numeric(18, 10);--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_runs_org_event_attempt_operation_unique' AND conrelid = '"public"."assistant_runs"'::regclass) THEN
    ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_org_event_attempt_operation_unique" UNIQUE("organization_id","queue_event_id","attempt","operation");
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_runs_audio_metrics_check' AND conrelid = '"public"."assistant_runs"'::regclass) THEN
    ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_audio_metrics_check" CHECK (("assistant_runs"."audio_duration_ms" is null or "assistant_runs"."audio_duration_ms" > 0) and ("assistant_runs"."audio_size_bytes" is null or "assistant_runs"."audio_size_bytes" > 0));
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_runs_estimated_cost_check' AND conrelid = '"public"."assistant_runs"'::regclass) THEN
    ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_estimated_cost_check" CHECK ("assistant_runs"."estimated_cost_usd" is null or "assistant_runs"."estimated_cost_usd" >= 0);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'assistant_runs_prompt_hash_check' AND conrelid = '"public"."assistant_runs"'::regclass) THEN
    ALTER TABLE "assistant_runs" ADD CONSTRAINT "assistant_runs_prompt_hash_check" CHECK ("assistant_runs"."prompt_hash" is null or length("assistant_runs"."prompt_hash") = 64);
  END IF;
END $$;