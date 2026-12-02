ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "actor_user_id" uuid;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messages_actor_user_id_user_id_fk' AND conrelid = '"public"."messages"'::regclass) THEN
    ALTER TABLE "messages" ADD CONSTRAINT "messages_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;