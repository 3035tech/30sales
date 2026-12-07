CREATE TABLE "inbox_reply_assessments" (
	"organization_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"inbound_message_id" uuid NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"model_key" text,
	"confidence" text,
	"error_code" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_reply_assessments_org_conversation_pk" PRIMARY KEY("organization_id","conversation_id"),
	CONSTRAINT "inbox_reply_assessments_outcome_check" CHECK ("inbox_reply_assessments"."outcome" in ('pending', 'needs_reply', 'resolved', 'uncertain', 'failed')),
	CONSTRAINT "inbox_reply_assessments_confidence_check" CHECK ("inbox_reply_assessments"."confidence" is null or "inbox_reply_assessments"."confidence" in ('high', 'medium', 'low'))
);
--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_conversation_tenant_fk" FOREIGN KEY ("conversation_id","organization_id") REFERENCES "public"."conversations"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_reply_assessments" ADD CONSTRAINT "inbox_reply_assessments_message_tenant_fk" FOREIGN KEY ("inbound_message_id","organization_id") REFERENCES "public"."messages"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_reply_assessments_org_message_idx" ON "inbox_reply_assessments" USING btree ("organization_id","inbound_message_id");