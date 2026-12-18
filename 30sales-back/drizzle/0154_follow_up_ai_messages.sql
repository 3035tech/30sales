ALTER TABLE "follow_up_sequence_steps" DROP CONSTRAINT "follow_up_sequence_steps_content_check";--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_content_check" CHECK ("action" != 'task' OR "task_title" IS NOT NULL);
