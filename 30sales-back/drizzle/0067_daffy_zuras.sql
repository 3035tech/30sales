ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "business_line_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_business_line_tenant_fk' AND conrelid = '"public"."leads"'::regclass) THEN
    ALTER TABLE "leads" ADD CONSTRAINT "leads_business_line_tenant_fk" FOREIGN KEY ("business_line_id","organization_id") REFERENCES "public"."business_lines"("id","organization_id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leads_org_business_line_status_idx" ON "leads" USING btree ("organization_id","business_line_id","status");