DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE t.typname = 'platform_role' AND n.nspname = 'auth') THEN
    CREATE TYPE "auth"."platform_role" AS ENUM('user', 'super_admin');
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "auth"."user" ADD COLUMN IF NOT EXISTS "platform_role" "auth"."platform_role" DEFAULT 'user' NOT NULL;