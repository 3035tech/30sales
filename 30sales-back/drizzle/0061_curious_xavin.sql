ALTER TABLE "business_lines" ADD COLUMN IF NOT EXISTS "is_default" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pipelines" ADD COLUMN IF NOT EXISTS "business_line_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pipelines_business_line_tenant_fk' AND conrelid = '"public"."pipelines"'::regclass) THEN
    ALTER TABLE "pipelines" ADD CONSTRAINT "pipelines_business_line_tenant_fk" FOREIGN KEY ("organization_id","business_line_id") REFERENCES "public"."business_lines"("organization_id","id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "business_lines_org_default_unique" ON "business_lines" USING btree ("organization_id") WHERE "business_lines"."is_default" = true;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pipelines_org_line_active_idx" ON "pipelines" USING btree ("organization_id","business_line_id","is_active","name");