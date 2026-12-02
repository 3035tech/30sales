ALTER TABLE "messages" DROP CONSTRAINT IF EXISTS "messages_provider_external_unique";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_conversation_external_unique' AND conrelid = '"public"."messages"'::regclass) THEN
    ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_external_unique" UNIQUE("organization_id","conversation_id","external_message_id");
  END IF;
END $$;