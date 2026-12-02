ALTER TABLE "conversation_reads" ADD COLUMN IF NOT EXISTS "last_read_message_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversation_reads_message_tenant_fk' AND conrelid = '"public"."conversation_reads"'::regclass) THEN
    ALTER TABLE "conversation_reads" ADD CONSTRAINT "conversation_reads_message_tenant_fk" FOREIGN KEY ("last_read_message_id","organization_id") REFERENCES "public"."messages"("id","organization_id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;