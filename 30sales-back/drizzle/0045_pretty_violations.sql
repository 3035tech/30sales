DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'account_market_segment' AND n.nspname = 'public') THEN
    CREATE TYPE "public"."account_market_segment" AS ENUM('education', 'sports', 'fitness', 'other');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "market_segment" "account_market_segment";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "student_count" integer;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'accounts_student_count_check' AND conrelid = '"public"."accounts"'::regclass) THEN
    ALTER TABLE "accounts" ADD CONSTRAINT "accounts_student_count_check" CHECK ("accounts"."student_count" is null or "accounts"."student_count" >= 0);
  END IF;
END $$;