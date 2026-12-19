-- M16 (Plan docs/M16-Plan.md): Präfixe test_ und body_ sind ab jetzt für Vorlagen reserviert. Gibt es schon einen eigenen Wert
-- mit diesem Präfix, bricht die Migration ab, statt still den falschen Eintrag zu treffen (Schlüssel stecken in Formeln,
-- Teameinstellungen und Spielereignissen, darum kein stilles Umbenennen). Betrieb.md beschreibt die Abhilfe.
DO $$
DECLARE clash text;
BEGIN
  SELECT string_agg(club_id::text || ': ' || key, ', ') INTO clash FROM metric_definitions
   WHERE template_key IS NULL AND (key LIKE 'test\_%' OR key LIKE 'body\_%');
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'M16: eigene Werte mit reserviertem Präfix test_/body_ gefunden (%). Bitte vor dem Update umbenennen, siehe docs/Betrieb.md.', clash;
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_day_metrics" (
	"test_day_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "test_day_metrics_test_day_id_metric_id_pk" PRIMARY KEY("test_day_id","metric_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"subgroup_id" uuid,
	"event_id" uuid,
	"held_on" date NOT NULL,
	"name" text NOT NULL,
	"closed_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "test_day_id" uuid;--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "attempt" integer;--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_day_metrics" ADD CONSTRAINT "test_day_metrics_test_day_id_test_days_id_fk" FOREIGN KEY ("test_day_id") REFERENCES "public"."test_days"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_day_metrics" ADD CONSTRAINT "test_day_metrics_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_days" ADD CONSTRAINT "test_days_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_days" ADD CONSTRAINT "test_days_subgroup_id_team_subgroups_id_fk" FOREIGN KEY ("subgroup_id") REFERENCES "public"."team_subgroups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_days" ADD CONSTRAINT "test_days_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_days" ADD CONSTRAINT "test_days_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_days" ADD CONSTRAINT "test_days_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "test_days_id_club_uq" ON "test_days" USING btree ("id","club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "test_days_team_held_idx" ON "test_days" USING btree ("team_id","held_on");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_test_day_club_fk" FOREIGN KEY ("test_day_id","club_id") REFERENCES "public"."test_days"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measurements_test_uq" ON "measurements" USING btree ("metric_id","player_id","test_day_id","attempt") WHERE "measurements"."test_day_id" is not null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measurements_test_day_idx" ON "measurements" USING btree ("test_day_id") WHERE "measurements"."test_day_id" is not null;--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_attempt_ck" CHECK ("attempt" IS NULL OR "attempt" BETWEEN 1 AND 10);--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_test_pair_ck" CHECK (("test_day_id" IS NULL) = ("attempt" IS NULL));--> statement-breakpoint
ALTER TABLE "test_days" ADD CONSTRAINT "test_days_name_ck" CHECK (char_length("name") BETWEEN 1 AND 80);--> statement-breakpoint
-- Körpermaße als Katalogeinträge für alle Vereine (gleiche Werte wie BODY_TEMPLATE, Test in m16.test.ts).
INSERT INTO "metric_definitions" ("club_id","key","name","short","unit","value_type","better","category","origin","scope","positions","definition","template_key","sort")
SELECT "id", 'body_height', 'Größe', 'Gr', 'cm', 'number', 'none', 'body', 'recorded', 'player', '{}'::text[], '{"kind":"recorded","agg":"last","min":80,"max":230,"decimals":0}'::jsonb, 'body_height', 20010 FROM "clubs"
ON CONFLICT ("club_id","key") DO NOTHING;--> statement-breakpoint
INSERT INTO "metric_definitions" ("club_id","key","name","short","unit","value_type","better","category","origin","scope","positions","definition","template_key","sort")
SELECT "id", 'body_weight', 'Gewicht', 'Gew', 'kg', 'number', 'none', 'body', 'recorded', 'player', '{}'::text[], '{"kind":"recorded","agg":"last","min":15,"max":150,"decimals":1}'::jsonb, 'body_weight', 20020 FROM "clubs"
ON CONFLICT ("club_id","key") DO NOTHING;--> statement-breakpoint
-- Bisherige Einzelwerte (M10) werden die ersten Messungen, datiert wie alle Körpermaße auf Mittag UTC (sonst gäbe es am Update-Tag zwei Werte).
-- Die Spalten bleiben vorerst stehen (Rollback auf 0.7.1), Rückbau später.
INSERT INTO "measurements" ("club_id","metric_id","player_id","measured_at","value","source")
SELECT p."club_id", md."id", p."id", (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '12 hours') AT TIME ZONE 'UTC', p."height_cm", 'manual' FROM "players" p
JOIN "metric_definitions" md ON md."club_id" = p."club_id" AND md."template_key" = 'body_height'
WHERE p."height_cm" IS NOT NULL AND p."anonymized_at" IS NULL;--> statement-breakpoint
INSERT INTO "measurements" ("club_id","metric_id","player_id","measured_at","value","source")
SELECT p."club_id", md."id", p."id", (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '12 hours') AT TIME ZONE 'UTC', p."weight_kg", 'manual' FROM "players" p
JOIN "metric_definitions" md ON md."club_id" = p."club_id" AND md."template_key" = 'body_weight'
WHERE p."weight_kg" IS NOT NULL AND p."anonymized_at" IS NULL;
