ALTER TABLE "kb_entry" ADD COLUMN IF NOT EXISTS "agenda_id" text;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "kb_entry" ADD CONSTRAINT "kb_entry_agenda_id_agenda_id_fk"
    FOREIGN KEY ("agenda_id") REFERENCES "public"."agenda"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kb_org_agenda_idx" ON "kb_entry" USING btree ("organization_id", "agenda_id");
