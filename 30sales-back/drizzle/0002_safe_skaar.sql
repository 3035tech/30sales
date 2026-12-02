ALTER TABLE "lead_status_history" ALTER COLUMN "from_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "lead_status_history" ALTER COLUMN "to_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "status" SET DEFAULT 'new'::text;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."lead_status";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'lead_status' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."lead_status" AS ENUM('new', 'researching', 'ready', 'queued', 'contacting', 'responded', 'converted_to_sdr', 'invalid_contact', 'no_channel', 'out_of_profile', 'duplicate_review', 'no_response', 'paused', 'do_not_contact');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "lead_status_history" ALTER COLUMN "from_status" SET DATA TYPE "public"."lead_status" USING "from_status"::"public"."lead_status";--> statement-breakpoint
ALTER TABLE "lead_status_history" ALTER COLUMN "to_status" SET DATA TYPE "public"."lead_status" USING "to_status"::"public"."lead_status";--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "status" SET DEFAULT 'new'::"public"."lead_status";--> statement-breakpoint
ALTER TABLE "leads" ALTER COLUMN "status" SET DATA TYPE "public"."lead_status" USING "status"::"public"."lead_status";