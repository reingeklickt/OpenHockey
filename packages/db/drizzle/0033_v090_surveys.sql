-- v0.9.0 Teil D: Fragebögen. Eindeutige Indizes vor den zusammengesetzten Fremdschlüsseln (id, club_id).
CREATE TABLE IF NOT EXISTS "survey_answers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"round_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"response_player_id" uuid,
	"value_num" numeric,
	"value_text" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "survey_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survey_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"sort" integer NOT NULL,
	"type" text NOT NULL,
	"label" text NOT NULL,
	"min" integer,
	"max" integer,
	"min_label" text,
	"max_label" text,
	"options" text[] DEFAULT '{}'::text[] NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"metric_id" uuid
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "survey_responses" (
	"round_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"answered_by_user_id" uuid,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "survey_responses_round_id_player_id_pk" PRIMARY KEY("round_id","player_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "survey_rounds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survey_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"event_id" uuid,
	"reminded_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "surveys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"subgroup_id" uuid,
	"kind" text DEFAULT 'survey' NOT NULL,
	"title" text NOT NULL,
	"anonymous" boolean DEFAULT false NOT NULL,
	"results" text DEFAULT 'staff' NOT NULL,
	"schedule" text NOT NULL,
	"weekdays" integer[] DEFAULT '{}'::int[] NOT NULL,
	"time_local" text,
	"open_hours" integer NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"event_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "measurements" ADD COLUMN "survey_round_id" uuid;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "survey_answers_round_idx" ON "survey_answers" USING btree ("round_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "survey_answers_player_idx" ON "survey_answers" USING btree ("response_player_id") WHERE "survey_answers"."response_player_id" is not null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "survey_questions_survey_idx" ON "survey_questions" USING btree ("survey_id","sort");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "survey_responses_player_idx" ON "survey_responses" USING btree ("player_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "survey_rounds_open_uq" ON "survey_rounds" USING btree ("survey_id","opens_at") WHERE "survey_rounds"."event_id" is null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "survey_rounds_event_uq" ON "survey_rounds" USING btree ("survey_id","event_id") WHERE "survey_rounds"."event_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "survey_rounds_id_club_uq" ON "survey_rounds" USING btree ("id","club_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "survey_rounds_closes_idx" ON "survey_rounds" USING btree ("closes_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "surveys_team_idx" ON "surveys" USING btree ("team_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "surveys_id_club_uq" ON "surveys" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measurements_survey_uq" ON "measurements" USING btree ("metric_id","player_id","survey_round_id") WHERE "measurements"."survey_round_id" is not null;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_question_id_survey_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."survey_questions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_round_club_fk" FOREIGN KEY ("round_id","club_id") REFERENCES "public"."survey_rounds"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_answers" ADD CONSTRAINT "survey_answers_player_club_fk" FOREIGN KEY ("response_player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_questions" ADD CONSTRAINT "survey_questions_survey_club_fk" FOREIGN KEY ("survey_id","club_id") REFERENCES "public"."surveys"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_questions" ADD CONSTRAINT "survey_questions_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_round_club_fk" FOREIGN KEY ("round_id","club_id") REFERENCES "public"."survey_rounds"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_rounds" ADD CONSTRAINT "survey_rounds_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "survey_rounds" ADD CONSTRAINT "survey_rounds_survey_club_fk" FOREIGN KEY ("survey_id","club_id") REFERENCES "public"."surveys"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "surveys" ADD CONSTRAINT "surveys_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "surveys" ADD CONSTRAINT "surveys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "surveys" ADD CONSTRAINT "surveys_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "surveys" ADD CONSTRAINT "surveys_subgroup_club_fk" FOREIGN KEY ("subgroup_id","club_id") REFERENCES "public"."team_subgroups"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_survey_round_club_fk" FOREIGN KEY ("survey_round_id","club_id") REFERENCES "public"."survey_rounds"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
-- Herkunft „survey“ (Fragebogen) und „derived“ (berechnet, Teil G Belastung) zulassen.
ALTER TABLE "measurements" DROP CONSTRAINT IF EXISTS "measurements_source_chk";
--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_source_chk" CHECK ("source" IN ('manual','adapter','device','survey','derived'));
