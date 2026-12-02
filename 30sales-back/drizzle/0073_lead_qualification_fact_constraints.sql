ALTER TABLE "lead_qualification_facts" DROP CONSTRAINT IF EXISTS "lead_qualification_facts_value_check";--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lead_qualification_facts_value_check' AND conrelid = '"public"."lead_qualification_facts"'::regclass) THEN
    ALTER TABLE "lead_qualification_facts" ADD CONSTRAINT "lead_qualification_facts_value_check" CHECK (("lead_qualification_facts"."state" in ('unknown', 'not_applicable') and "lead_qualification_facts"."value" is null) or ("lead_qualification_facts"."state" not in ('unknown', 'not_applicable') and "lead_qualification_facts"."value" is not null and length(trim("lead_qualification_facts"."value")) between 1 and 2000));
  END IF;
END $$;