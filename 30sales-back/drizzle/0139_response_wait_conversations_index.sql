ALTER TABLE "inbox_reply_assessments" DROP CONSTRAINT "inbox_reply_assessments_outcome_check";--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" DROP CONSTRAINT "inbox_reply_assessments_confidence_check";--> statement-breakpoint
CREATE INDEX "conversations_org_type_automation_idx" ON "conversations" USING btree ("organization_id","conversation_type","automation_mode");--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_outcome_check" CHECK ("inbox_reply_assessments"."outcome" in ('pending', 'needs_reply', 'resolved', 'uncertain', 'failed'));--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_confidence_check" CHECK ("inbox_reply_assessments"."confidence" is null or "inbox_reply_assessments"."confidence" in ('high', 'medium', 'low'));
