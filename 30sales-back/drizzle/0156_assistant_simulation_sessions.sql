CREATE TABLE "assistant_simulation_sessions" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"business_line_id" uuid NOT NULL,
	"assistant_profile_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"state" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_simulation_sessions" ADD CONSTRAINT "assistant_simulation_sessions_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_simulation_sessions" ADD CONSTRAINT "assistant_simulation_sessions_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_simulation_sessions" ADD CONSTRAINT "assistant_simulation_sessions_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_simulation_sessions" ADD CONSTRAINT "assistant_simulation_sessions_line_tenant_fk" FOREIGN KEY ("organization_id","business_line_id") REFERENCES "public"."business_lines"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_simulation_sessions" ADD CONSTRAINT "assistant_simulation_sessions_profile_scope_fk" FOREIGN KEY ("assistant_profile_id","organization_id","business_line_id") REFERENCES "public"."assistant_profiles"("id","organization_id","business_line_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_simulation_sessions_tenant_line_updated_idx" ON "assistant_simulation_sessions" USING btree ("organization_id","business_line_id","updated_at");--> statement-breakpoint
