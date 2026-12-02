DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'member_organization_id_id_unique' AND conrelid = '"auth"."member"'::regclass) THEN
    ALTER TABLE "auth"."member" ADD CONSTRAINT "member_organization_id_id_unique" UNIQUE("organization_id","id");
  END IF;
END $$;