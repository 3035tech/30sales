ALTER TABLE "assistant_profiles" ADD COLUMN "agent_type" text;--> statement-breakpoint
UPDATE "assistant_profiles" SET "agent_type" = 'first_contact' WHERE "direction" = 'outbound';--> statement-breakpoint
ALTER TABLE "assistant_profiles" ADD CONSTRAINT "assistant_profiles_agent_type_check" CHECK ("assistant_profiles"."agent_type" is null or "assistant_profiles"."agent_type" in ('first_contact', 'follow_up', 'reply'));
