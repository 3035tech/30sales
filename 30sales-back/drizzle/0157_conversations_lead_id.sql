ALTER TABLE "conversations" ADD COLUMN "lead_id" uuid;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_lead_tenant_fk" FOREIGN KEY ("lead_id","organization_id") REFERENCES "public"."leads"("id","organization_id") ON DELETE restrict ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "conversations_org_lead_id_idx" ON "conversations" USING btree ("organization_id","lead_id");

-- Backfill lead_id for prospecting conversations.
-- external_conversation_id format: 'prospecting:{assistantProfileId}:{leadId}'
UPDATE conversations
SET lead_id = split_part(external_conversation_id, ':', 3)::uuid
WHERE origin = 'prospecting'
  AND lead_id IS NULL
  AND external_conversation_id ~ '^prospecting:[0-9a-f-]{36}:[0-9a-f-]{36}$'
  AND EXISTS (
    SELECT 1 FROM leads
    WHERE leads.id = split_part(conversations.external_conversation_id, ':', 3)::uuid
      AND leads.organization_id = conversations.organization_id
  );

-- Backfill person_id for prospecting conversations where it is null,
-- using the lead's own person_id resolved above.
UPDATE conversations
SET person_id = leads.person_id
FROM leads
WHERE conversations.lead_id = leads.id
  AND conversations.organization_id = leads.organization_id
  AND conversations.origin = 'prospecting'
  AND conversations.person_id IS NULL
  AND leads.person_id IS NOT NULL;
