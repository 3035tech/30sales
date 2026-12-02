ALTER TABLE "conversations" ADD COLUMN "assistant_follow_up_title" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "assistant_follow_up_due_at" timestamp with time zone;