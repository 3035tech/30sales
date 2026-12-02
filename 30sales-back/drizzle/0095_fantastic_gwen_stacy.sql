DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'account_industry' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."account_industry" AS ENUM('education', 'sports', 'vehicle_rental', 'professional_services', 'retail', 'hospitality', 'nonprofit', 'other');
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'opportunity_creation_mode' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."opportunity_creation_mode" AS ENUM('human', 'ai', 'import', 'system');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "industry" "account_industry";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "employee_count" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "created_by_type" "opportunity_creation_mode" DEFAULT 'human' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "student_count_snapshot" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "employee_count_snapshot" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "quoted_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "quoted_currency" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN IF NOT EXISTS "quoted_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_employee_count_check' AND conrelid = '"public"."accounts"'::regclass) THEN
    ALTER TABLE "accounts" ADD CONSTRAINT "accounts_employee_count_check" CHECK ("accounts"."employee_count" is null or "accounts"."employee_count" >= 0);
  END IF;
END $$;