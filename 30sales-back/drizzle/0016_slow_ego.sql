ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "credentials_ciphertext" text;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "credentials_iv" text;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "credentials_auth_tag" text;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_conversation_idempotency_unique' AND conrelid = '"public"."messages"'::regclass) THEN
    ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_idempotency_unique" UNIQUE("organization_id","conversation_id","idempotency_key");
  END IF;
END $$;