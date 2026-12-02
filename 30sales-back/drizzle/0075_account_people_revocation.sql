DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'account_person_status' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."account_person_status" AS ENUM('active', 'revoked');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "account_people" ADD COLUMN IF NOT EXISTS "status" "account_person_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_people" ADD COLUMN IF NOT EXISTS "revoked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "account_people" ADD COLUMN IF NOT EXISTS "revoked_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_people_revoked_by_user_id_user_id_fk' AND conrelid = '"public"."account_people"'::regclass) THEN
    ALTER TABLE "account_people" ADD CONSTRAINT "account_people_revoked_by_user_id_user_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "account_people_org_account_status_idx" ON "account_people" USING btree ("organization_id","account_id","status");--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'account_people_revocation_check' AND conrelid = '"public"."account_people"'::regclass) THEN
    ALTER TABLE "account_people" ADD CONSTRAINT "account_people_revocation_check" CHECK (("account_people"."status" = 'active' and "account_people"."revoked_at" is null) or ("account_people"."status" = 'revoked' and "account_people"."revoked_at" is not null));
  END IF;
END $$;
