ALTER TABLE "agenda" ADD COLUMN IF NOT EXISTS "user_id" text REFERENCES "user"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agenda_org_user_uq" ON "agenda" ("organization_id", "user_id") WHERE "user_id" IS NOT NULL;
