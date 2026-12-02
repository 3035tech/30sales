DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'opportunity_stage_history_from_pipeline_tenant_fk' AND conrelid = '"public"."opportunity_stage_history"'::regclass) THEN
    ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_from_pipeline_tenant_fk" FOREIGN KEY ("organization_id","from_pipeline_id") REFERENCES "public"."pipelines"("organization_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'opportunity_stage_history_to_pipeline_tenant_fk' AND conrelid = '"public"."opportunity_stage_history"'::regclass) THEN
    ALTER TABLE "opportunity_stage_history" ADD CONSTRAINT "opportunity_stage_history_to_pipeline_tenant_fk" FOREIGN KEY ("organization_id","to_pipeline_id") REFERENCES "public"."pipelines"("organization_id","id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;