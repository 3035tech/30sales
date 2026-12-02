ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_account_tenant_fk";
--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_person_tenant_fk";
--> statement-breakpoint
ALTER TABLE "conversations" DROP CONSTRAINT IF EXISTS "conversations_opportunity_tenant_fk";
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_account_tenant_fk' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_account_tenant_fk" FOREIGN KEY ("account_id","organization_id") REFERENCES "public"."accounts"("id","organization_id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_person_tenant_fk' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_person_tenant_fk" FOREIGN KEY ("person_id","organization_id") REFERENCES "public"."people"("id","organization_id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_opportunity_tenant_fk' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_opportunity_tenant_fk" FOREIGN KEY ("opportunity_id","organization_id") REFERENCES "public"."opportunities"("id","organization_id") ON DELETE restrict ON UPDATE no action;
  END IF;
END $$;