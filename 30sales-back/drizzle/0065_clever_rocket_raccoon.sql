ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "business_line_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messaging_channels_business_line_tenant_fk' AND conrelid = '"public"."messaging_channels"'::regclass) THEN
    ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_business_line_tenant_fk" FOREIGN KEY ("organization_id","business_line_id") REFERENCES "public"."business_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messaging_channels_org_line_active_idx" ON "messaging_channels" USING btree ("organization_id","business_line_id","is_active");