CREATE TABLE IF NOT EXISTS "message_hidden_for_users" (
	"organization_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"hidden_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_hidden_for_users_pk" PRIMARY KEY("organization_id","message_id","user_id")
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_hidden_for_users_organization_id_organization_id_fk' AND conrelid = '"public"."message_hidden_for_users"'::regclass) THEN
    ALTER TABLE "message_hidden_for_users" ADD CONSTRAINT "message_hidden_for_users_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "auth"."organization"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_hidden_for_users_user_id_user_id_fk' AND conrelid = '"public"."message_hidden_for_users"'::regclass) THEN
    ALTER TABLE "message_hidden_for_users" ADD CONSTRAINT "message_hidden_for_users_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_hidden_for_users_message_tenant_fk' AND conrelid = '"public"."message_hidden_for_users"'::regclass) THEN
    ALTER TABLE "message_hidden_for_users" ADD CONSTRAINT "message_hidden_for_users_message_tenant_fk" FOREIGN KEY ("message_id","organization_id") REFERENCES "public"."messages"("id","organization_id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_hidden_for_users_org_user_idx" ON "message_hidden_for_users" USING btree ("organization_id","user_id","message_id");