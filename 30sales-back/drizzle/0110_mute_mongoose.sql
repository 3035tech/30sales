DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'opportunity_plan_interest' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."opportunity_plan_interest" AS ENUM('starter', 'pro', 'enterprise');
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'opportunity_source_origin' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."opportunity_source_origin" AS ENUM('outbound_whatsapp', 'referral', 'direct_contact');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "last_contacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "plan_interest" "opportunity_plan_interest";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "source_origin" "opportunity_source_origin";
