ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_window_start" text DEFAULT '09:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_window_end" text DEFAULT '17:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_time_zone" text DEFAULT 'America/Sao_Paulo' NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_daily_first_contact_limit" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_allow_saturday" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_allow_sunday" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD COLUMN "outreach_respect_holiday_calendar" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD CONSTRAINT "assistant_profiles_outreach_window_check" CHECK ("assistant_profiles"."outreach_window_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "assistant_profiles"."outreach_window_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "assistant_profiles"."outreach_window_start" < "assistant_profiles"."outreach_window_end");--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD CONSTRAINT "assistant_profiles_outreach_daily_limit_check" CHECK ("assistant_profiles"."outreach_daily_first_contact_limit" between 1 and 80);