CREATE TABLE "inbox_reply_snippets" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"business_line_id" uuid NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"body_text" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_reply_snippets_id_organization_unique" UNIQUE("id","organization_id"),
	CONSTRAINT "inbox_reply_snippets_title_length_check" CHECK (length(trim("inbox_reply_snippets"."title")) between 2 and 80),
	CONSTRAINT "inbox_reply_snippets_body_length_check" CHECK (length(trim("inbox_reply_snippets"."body_text")) between 1 and 4096),
	CONSTRAINT "inbox_reply_snippets_category_check" CHECK ("inbox_reply_snippets"."category" in ('general', 'presentation', 'qualification', 'pricing', 'scheduling', 'follow_up'))
);
--> statement-breakpoint
ALTER TABLE "inbox_reply_snippets" ADD CONSTRAINT "inbox_reply_snippets_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_reply_snippets" ADD CONSTRAINT "inbox_reply_snippets_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_reply_snippets" ADD CONSTRAINT "inbox_reply_snippets_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_reply_snippets" ADD CONSTRAINT "inbox_reply_snippets_line_tenant_fk" FOREIGN KEY ("business_line_id","organization_id") REFERENCES "public"."business_lines"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_reply_snippets_org_line_title_unique" ON "inbox_reply_snippets" USING btree ("organization_id","business_line_id",lower(trim("title")));--> statement-breakpoint
CREATE INDEX "inbox_reply_snippets_org_line_category_title_idx" ON "inbox_reply_snippets" USING btree ("organization_id","business_line_id","category","title");