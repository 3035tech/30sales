ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "connection_status" text;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD COLUMN IF NOT EXISTS "connection_updated_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messaging_channels_connection_status_check' AND conrelid = '"public"."messaging_channels"'::regclass) THEN
    ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_connection_status_check" CHECK ("messaging_channels"."connection_status" is null or "messaging_channels"."connection_status" in ('connected', 'connecting', 'disconnected', 'unknown'));
  END IF;
END $$;
