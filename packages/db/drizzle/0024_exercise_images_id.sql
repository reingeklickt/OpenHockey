-- M13 Ausbaufähigkeit: eigene ID und Reihenfolge für Übungsbilder. Ein Bild je Übung hält ab jetzt ein eindeutiger Index;
-- mehrere Bilder später nur durch Entfernen des Index. Vorhandene Bilder bleiben erhalten.
ALTER TABLE "exercise_images" DROP CONSTRAINT IF EXISTS "exercise_images_pkey";--> statement-breakpoint
ALTER TABLE "exercise_images" ADD COLUMN IF NOT EXISTS "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "exercise_images" ADD CONSTRAINT "exercise_images_pkey" PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "exercise_images" ADD COLUMN IF NOT EXISTS "sort" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "exercise_images_exercise_uq" ON "exercise_images" USING btree ("exercise_id");
