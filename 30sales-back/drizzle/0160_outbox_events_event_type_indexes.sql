CREATE INDEX IF NOT EXISTS "outbox_events_org_event_type_status_idx" ON "outbox_events" USING btree ("organization_id","event_type","status");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "outbox_events_event_type_status_available_idx" ON "outbox_events" USING btree ("event_type","status","available_at");
