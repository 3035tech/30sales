ALTER TABLE "assistant_profiles" ADD COLUMN IF NOT EXISTS "objection_playbook" jsonb DEFAULT '[]'::jsonb NOT NULL;
