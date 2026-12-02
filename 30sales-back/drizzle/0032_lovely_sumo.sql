DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_notifications_task_tenant_fk' AND conrelid = '"public"."user_notifications"'::regclass) THEN
    ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_task_tenant_fk" FOREIGN KEY ("task_id","organization_id") REFERENCES "public"."tasks"("id","organization_id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;