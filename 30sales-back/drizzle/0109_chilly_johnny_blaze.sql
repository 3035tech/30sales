DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'task_type' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."task_type" AS ENUM('general', 'follow_up', 'call', 'meeting', 'email', 'message', 'research');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "type" "task_type" DEFAULT 'general' NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_type_status_due_idx" ON "tasks" USING btree ("organization_id","type","status","due_at");