ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "provider_archived" boolean;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "provider_pinned" boolean;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "provider_unread_count" integer;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "provider_deleted" boolean;