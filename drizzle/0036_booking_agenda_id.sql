-- Multi-calendario (Slice 2): citas y ofertas ligadas a un calendario/doctor.
-- Aditiva y re-ejecutable (Constitución IV).

ALTER TABLE "booking" ADD COLUMN IF NOT EXISTS "agenda_id" text;--> statement-breakpoint
ALTER TABLE "offered_slot" ADD COLUMN IF NOT EXISTS "agenda_id" text;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "booking" ADD CONSTRAINT "booking_agenda_id_agenda_id_fk" FOREIGN KEY ("agenda_id") REFERENCES "public"."agenda"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint

DO $$ BEGIN
	ALTER TABLE "offered_slot" ADD CONSTRAINT "offered_slot_agenda_id_agenda_id_fk" FOREIGN KEY ("agenda_id") REFERENCES "public"."agenda"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "booking_org_agenda_when_idx" ON "booking" USING btree ("organization_id","agenda_id","scheduled_at");--> statement-breakpoint
DROP INDEX IF EXISTS "booking_org_active_slot_uq";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "booking_org_agenda_active_slot_uq" ON "booking" USING btree ("organization_id", COALESCE("agenda_id", ''), "scheduled_at") WHERE "booking"."status" in ('agendada','realizada') and "booking"."is_test" = false;
