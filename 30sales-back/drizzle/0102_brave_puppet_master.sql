ALTER TABLE "messaging_channels" ADD COLUMN "daily_contact_goal" integer;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD COLUMN "monthly_contact_goal" integer;--> statement-breakpoint
UPDATE "messaging_channels" SET "daily_contact_goal" = "daily_new_contact_goal" WHERE "daily_new_contact_goal" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_daily_contact_goal_check" CHECK ("messaging_channels"."daily_contact_goal" is null or "messaging_channels"."daily_contact_goal" between 1 and 10000);--> statement-breakpoint
ALTER TABLE "messaging_channels" ADD CONSTRAINT "messaging_channels_monthly_contact_goal_check" CHECK ("messaging_channels"."monthly_contact_goal" is null or "messaging_channels"."monthly_contact_goal" between 1 and 10000);
