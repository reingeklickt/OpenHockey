-- M21 Teil B (docs/M21-Plan.md): Modul Körper- und Vitalwerte (Kategorie vital), Testprogramme je Altersklasse.
-- Eigene Werte dürfen das neue Vorlagen-Präfix vital_ nicht belegen (sonst Kollision beim Einspielen der Vorlage).
DO $$
DECLARE clash text;
BEGIN
  SELECT string_agg(key, ', ') INTO clash FROM metric_definitions WHERE key LIKE 'vital\_%' AND template_key IS NULL;
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'M21: eigene Werte mit reserviertem Präfix vital_ gefunden (%). Bitte vor dem Update umbenennen, siehe docs/Betrieb.md.', clash;
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "metric_definitions" DROP CONSTRAINT IF EXISTS "metric_definitions_category_chk";--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_category_chk" CHECK ("category" IN ('game','test','body','wellness','load','vital'));--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_program_metrics" (
	"program_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "test_program_metrics_program_id_metric_id_pk" PRIMARY KEY("program_id","metric_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"age_from" integer NOT NULL,
	"age_to" integer NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"template_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "test_programs_age_chk" CHECK ("test_programs"."age_from" <= "test_programs"."age_to")
);
--> statement-breakpoint
-- Eindeutiger Index vor den zusammengesetzten Fremdschlüsseln, die ihn brauchen.
CREATE UNIQUE INDEX IF NOT EXISTS "test_programs_id_club_uq" ON "test_programs" USING btree ("id","club_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "vital_access_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vital_access_log_action_chk" CHECK ("vital_access_log"."action" in ('view', 'add', 'remove'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_program_metrics" ADD CONSTRAINT "test_program_metrics_program_club_fk" FOREIGN KEY ("program_id","club_id") REFERENCES "public"."test_programs"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_program_metrics" ADD CONSTRAINT "test_program_metrics_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_programs" ADD CONSTRAINT "test_programs_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "vital_access_log" ADD CONSTRAINT "vital_access_log_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "vital_access_log" ADD CONSTRAINT "vital_access_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "vital_access_log" ADD CONSTRAINT "vital_access_log_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "test_programs_template_uq" ON "test_programs" USING btree ("club_id","template_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vital_access_log_player_idx" ON "vital_access_log" USING btree ("player_id","at");