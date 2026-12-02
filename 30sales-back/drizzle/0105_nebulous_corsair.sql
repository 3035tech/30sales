ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "source_conversation_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_source_conversation_tenant_fk' AND conrelid = '"public"."tasks"'::regclass) THEN
    ALTER TABLE "tasks" ADD CONSTRAINT "tasks_source_conversation_tenant_fk" FOREIGN KEY ("source_conversation_id","organization_id") REFERENCES "public"."conversations"("id","organization_id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_source_conversation_idx" ON "tasks" USING btree ("organization_id","source_conversation_id");