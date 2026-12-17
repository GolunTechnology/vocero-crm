-- Multi-calendario (Slice 1): N agendas/especialistas por organización.
-- Aditiva y re-ejecutable (Constitución IV).

CREATE TABLE IF NOT EXISTS "agenda" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"color" text DEFAULT '#2563eb' NOT NULL,
	"weekly_hours" jsonb NOT NULL,
	"slot_minutes" integer DEFAULT 30 NOT NULL,
	"buffer_minutes" integer DEFAULT 0 NOT NULL,
	"min_notice_hours" integer DEFAULT 2 NOT NULL,
	"max_days_ahead" integer DEFAULT 7 NOT NULL,
	"timezone" text DEFAULT 'America/Mexico_City' NOT NULL,
	"connector" text DEFAULT 'enlace-fijo' NOT NULL,
	"meeting_link" text,
	"google_calendar_id" text,
	"active" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agenda" ADD CONSTRAINT "agenda_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null; END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agenda_org_idx" ON "agenda" USING btree ("organization_id","sort_order");
