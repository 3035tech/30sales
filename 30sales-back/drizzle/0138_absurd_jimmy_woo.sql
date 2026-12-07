DROP INDEX "inbox_reply_assessments_org_message_idx";--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" DROP CONSTRAINT "inbox_reply_assessments_org_conversation_pk";--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_org_message_pk" PRIMARY KEY("organization_id","inbound_message_id");--> statement-breakpoint
CREATE INDEX "inbox_reply_assessments_org_conversation_idx" ON "inbox_reply_assessments" USING btree ("organization_id","conversation_id");