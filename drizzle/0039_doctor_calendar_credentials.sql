ALTER TABLE "zoom_credentials" ADD COLUMN IF NOT EXISTS "agenda_id" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "zoom_credentials" ADD CONSTRAINT "zoom_credentials_agenda_id_agenda_id_fk"
    FOREIGN KEY ("agenda_id") REFERENCES "public"."agenda"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DROP INDEX IF EXISTS "zoom_credentials_org_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "zoom_credentials_org_global_uq"
  ON "zoom_credentials" USING btree ("organization_id")
  WHERE "agenda_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "zoom_credentials_org_agenda_uq"
  ON "zoom_credentials" USING btree ("organization_id", "agenda_id")
  WHERE "agenda_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "google_credentials" ADD COLUMN IF NOT EXISTS "agenda_id" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "google_credentials" ADD CONSTRAINT "google_credentials_agenda_id_agenda_id_fk"
    FOREIGN KEY ("agenda_id") REFERENCES "public"."agenda"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DROP INDEX IF EXISTS "google_credentials_org_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "google_credentials_org_global_uq"
  ON "google_credentials" USING btree ("organization_id")
  WHERE "agenda_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "google_credentials_org_agenda_uq"
  ON "google_credentials" USING btree ("organization_id", "agenda_id")
  WHERE "agenda_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "microsoft_credentials" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "public"."organization"("id") ON DELETE CASCADE,
  "agenda_id" text REFERENCES "public"."agenda"("id") ON DELETE CASCADE,
  "tenant_id" text DEFAULT 'common' NOT NULL,
  "client_id" text NOT NULL,
  "client_secret_cipher" text NOT NULL,
  "client_secret_iv" text NOT NULL,
  "client_secret_tag" text NOT NULL,
  "refresh_token_cipher" text NOT NULL,
  "refresh_token_iv" text NOT NULL,
  "refresh_token_tag" text NOT NULL,
  "calendar_id" text DEFAULT 'primary' NOT NULL,
  "status" text DEFAULT 'connected' NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "microsoft_credentials_org_global_uq"
  ON "microsoft_credentials" USING btree ("organization_id")
  WHERE "agenda_id" IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "microsoft_credentials_org_agenda_uq"
  ON "microsoft_credentials" USING btree ("organization_id", "agenda_id")
  WHERE "agenda_id" IS NOT NULL;
