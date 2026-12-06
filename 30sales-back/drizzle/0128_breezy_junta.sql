ALTER TABLE "opportunity_proposals" ALTER COLUMN "sent_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_proposals" ADD COLUMN "status" text DEFAULT 'sent' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_proposals" ADD COLUMN "content_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "opportunity_proposals" ADD CONSTRAINT "opportunity_proposals_status_check" CHECK ("opportunity_proposals"."status" in ('generated', 'sent'));