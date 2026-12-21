ALTER TABLE "assistant_profiles" ADD COLUMN "objection_playbook" jsonb DEFAULT '[]'::jsonb NOT NULL;
