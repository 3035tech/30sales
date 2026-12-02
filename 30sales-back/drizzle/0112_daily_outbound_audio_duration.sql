ALTER TABLE "message_attachments" ADD COLUMN IF NOT EXISTS "audio_duration_ms" integer;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'message_attachments_audio_duration_check' AND conrelid = '"public"."message_attachments"'::regclass) THEN
    ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_audio_duration_check" CHECK ("audio_duration_ms" is null or "audio_duration_ms" > 0);
  END IF;
END $$;
