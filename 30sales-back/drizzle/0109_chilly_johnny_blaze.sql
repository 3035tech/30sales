CREATE TYPE "public"."task_type" AS ENUM('general', 'follow_up', 'call', 'meeting', 'email', 'message', 'research');--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "type" "task_type" DEFAULT 'general' NOT NULL;--> statement-breakpoint
CREATE INDEX "tasks_org_type_status_due_idx" ON "tasks" USING btree ("organization_id","type","status","due_at");