CREATE TABLE "business_line_proposal_templates" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"business_line_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"document" jsonb NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_line_proposal_templates_version_unique" UNIQUE("organization_id","business_line_id","version"),
	CONSTRAINT "business_line_proposal_templates_version_check" CHECK ("business_line_proposal_templates"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "business_line_proposal_templates" ADD CONSTRAINT "business_line_proposal_templates_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_line_proposal_templates" ADD CONSTRAINT "business_line_proposal_templates_line_tenant_fk" FOREIGN KEY ("business_line_id","organization_id") REFERENCES "public"."business_lines"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "business_line_proposal_templates_org_line_version_idx" ON "business_line_proposal_templates" USING btree ("organization_id","business_line_id","version");