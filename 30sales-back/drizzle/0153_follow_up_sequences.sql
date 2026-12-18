CREATE TABLE "follow_up_sequences" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"business_line_id" uuid,
	"name" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "follow_up_sequence_steps" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sequence_id" uuid NOT NULL,
	"step_order" integer NOT NULL,
	"delay_days" integer DEFAULT 1 NOT NULL,
	"action" text DEFAULT 'message' NOT NULL,
	"message_template" text,
	"task_title" text,
	"task_type" text DEFAULT 'call' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "follow_up_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sequence_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"conversation_id" uuid,
	"channel_id" uuid,
	"enrolled_by_user_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"current_step" integer DEFAULT 1 NOT NULL,
	"next_step_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "follow_up_sequences" ADD CONSTRAINT "follow_up_sequences_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_sequences" ADD CONSTRAINT "follow_up_sequences_created_by_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_sequences" ADD CONSTRAINT "follow_up_sequences_id_organization_unique" UNIQUE ("id", "organization_id");--> statement-breakpoint
ALTER TABLE "follow_up_sequences" ADD CONSTRAINT "follow_up_sequences_name_length_check" CHECK (length(trim("name")) between 2 and 100);--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_sequence_tenant_fk" FOREIGN KEY ("sequence_id","organization_id") REFERENCES "public"."follow_up_sequences"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_action_check" CHECK ("action" in ('message', 'task'));--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_delay_check" CHECK ("delay_days" >= 1 and "delay_days" <= 365);--> statement-breakpoint
ALTER TABLE "follow_up_sequence_steps" ADD CONSTRAINT "follow_up_sequence_steps_content_check" CHECK (("action" = 'message' and "message_template" is not null) or ("action" = 'task' and "task_title" is not null));--> statement-breakpoint
CREATE UNIQUE INDEX "follow_up_sequence_steps_sequence_order_unique" ON "follow_up_sequence_steps" USING btree ("sequence_id","step_order");--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_enrolled_by_user_id_fk" FOREIGN KEY ("enrolled_by_user_id") REFERENCES "auth"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_sequence_tenant_fk" FOREIGN KEY ("sequence_id","organization_id") REFERENCES "public"."follow_up_sequences"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_lead_tenant_fk" FOREIGN KEY ("lead_id","organization_id") REFERENCES "public"."leads"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_conversation_tenant_fk" FOREIGN KEY ("conversation_id","organization_id") REFERENCES "public"."conversations"("id","organization_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_channel_tenant_fk" FOREIGN KEY ("channel_id","organization_id") REFERENCES "public"."messaging_channels"("id","organization_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_up_enrollments" ADD CONSTRAINT "follow_up_enrollments_status_check" CHECK ("status" in ('active', 'paused', 'completed', 'stopped'));--> statement-breakpoint
CREATE UNIQUE INDEX "follow_up_enrollments_active_lead_sequence_unique" ON "follow_up_enrollments" USING btree ("organization_id","sequence_id","lead_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE INDEX "follow_up_enrollments_org_status_next_idx" ON "follow_up_enrollments" USING btree ("organization_id","status","next_step_at");--> statement-breakpoint
CREATE INDEX "follow_up_enrollments_org_lead_idx" ON "follow_up_enrollments" USING btree ("organization_id","lead_id");
