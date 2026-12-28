ALTER TABLE "conversations" ADD COLUMN "lead_id" uuid;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_lead_tenant_fk" FOREIGN KEY ("lead_id","organization_id") REFERENCES "public"."leads"("id","organization_id") ON DELETE restrict ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "conversations_org_lead_id_idx" ON "conversations" USING btree ("organization_id","lead_id");
