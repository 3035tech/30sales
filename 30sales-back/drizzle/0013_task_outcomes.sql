ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_result" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "completion_note" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_completion_result_check' AND conrelid = '"public"."tasks"'::regclass) THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_completion_result_check" CHECK ("tasks"."completion_result" is null or "tasks"."completion_result" in ('completed', 'contacted', 'no_response', 'follow_up'));
  END IF;
END $$;