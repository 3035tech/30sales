DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'contact_outreach_basis' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."contact_outreach_basis" AS ENUM('documented_permission', 'existing_relationship', 'organization_policy', 'other');
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'contact_outreach_decision' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."contact_outreach_decision" AS ENUM('pending', 'approved', 'blocked');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD COLUMN IF NOT EXISTS "outreach_decision" "contact_outreach_decision" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD COLUMN IF NOT EXISTS "outreach_basis" "contact_outreach_basis";--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD COLUMN IF NOT EXISTS "outreach_evidence" text;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD COLUMN IF NOT EXISTS "outreach_reviewed_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "lead_contacts" ADD COLUMN IF NOT EXISTS "outreach_reviewed_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_contacts_outreach_reviewed_by_user_id_user_id_fk' AND conrelid = '"public"."lead_contacts"'::regclass) THEN
    ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_outreach_reviewed_by_user_id_user_id_fk" FOREIGN KEY ("outreach_reviewed_by_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_contacts_outreach_evidence_length_check' AND conrelid = '"public"."lead_contacts"'::regclass) THEN
    ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_outreach_evidence_length_check" CHECK ("lead_contacts"."outreach_evidence" is null or length("lead_contacts"."outreach_evidence") <= 2000);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_contacts_outreach_review_check' AND conrelid = '"public"."lead_contacts"'::regclass) THEN
    ALTER TABLE "lead_contacts" ADD CONSTRAINT "lead_contacts_outreach_review_check" CHECK (("lead_contacts"."outreach_decision" = 'pending' and "lead_contacts"."outreach_basis" is null and "lead_contacts"."outreach_evidence" is null and "lead_contacts"."outreach_reviewed_at" is null) or ("lead_contacts"."outreach_decision" <> 'pending' and "lead_contacts"."outreach_basis" is not null and "lead_contacts"."outreach_evidence" is not null and "lead_contacts"."outreach_reviewed_at" is not null));
  END IF;
END $$;