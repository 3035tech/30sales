ALTER TABLE "agent_settings" DROP CONSTRAINT IF EXISTS "agent_settings_org_agent_unique";--> statement-breakpoint
ALTER TABLE "agent_settings" ADD COLUMN IF NOT EXISTS "business_line_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'agent_settings_business_line_tenant_fk' AND conrelid = '"public"."agent_settings"'::regclass) THEN
    ALTER TABLE "agent_settings" ADD CONSTRAINT "agent_settings_business_line_tenant_fk" FOREIGN KEY ("organization_id","business_line_id") REFERENCES "public"."business_lines"("organization_id","id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_settings_org_agent_global_unique" ON "agent_settings" USING btree ("organization_id","agent_key") WHERE "agent_settings"."business_line_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_settings_org_line_agent_unique" ON "agent_settings" USING btree ("organization_id","business_line_id","agent_key") WHERE "agent_settings"."business_line_id" is not null;