ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_to_user_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_assigned_to_user_id_user_id_fk' AND conrelid = '"public"."leads"'::regclass) THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_assigned_to_user_id_user_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_assignee_status_idx" ON "leads" USING btree ("organization_id","assigned_to_user_id","status");