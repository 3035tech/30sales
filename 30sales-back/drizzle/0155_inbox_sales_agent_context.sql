ALTER TABLE "assistant_profiles" DROP CONSTRAINT "assistant_profiles_reply_context_check";
--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD CONSTRAINT "assistant_profiles_reply_context_check" CHECK ("assistant_profiles"."reply_context" in ('inbound', 'prospecting', 'campaign', 'inbox_sales'));
--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_profiles_inbox_sales_line_unique" ON "assistant_profiles" USING btree ("organization_id", "business_line_id") WHERE "direction" = 'inbound' and "reply_context" = 'inbox_sales';
