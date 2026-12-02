CREATE TYPE "public"."opportunity_plan_interest" AS ENUM('starter', 'pro', 'enterprise');--> statement-breakpoint
CREATE TYPE "public"."opportunity_source_origin" AS ENUM('outbound_whatsapp', 'referral', 'direct_contact');--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "last_contacted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "plan_interest" "opportunity_plan_interest";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "source_origin" "opportunity_source_origin";