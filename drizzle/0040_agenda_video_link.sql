ALTER TABLE "calendar_settings" ADD COLUMN IF NOT EXISTS "include_video_link" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "agenda" ADD COLUMN IF NOT EXISTS "include_video_link" boolean DEFAULT true NOT NULL;
