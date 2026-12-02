DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conversations_assistant_follow_up_pair_check' AND conrelid = '"public"."conversations"'::regclass) THEN
    ALTER TABLE "conversations" ADD CONSTRAINT "conversations_assistant_follow_up_pair_check" CHECK (("conversations"."assistant_follow_up_title" is null) = ("conversations"."assistant_follow_up_due_at" is null));
  END IF;
END $$;