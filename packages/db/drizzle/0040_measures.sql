CREATE TYPE "public"."measure_kind" AS ENUM('camp', 'tournament', 'trip', 'other');--> statement-breakpoint
CREATE TYPE "public"."measure_participant_status" AS ENUM('invited', 'confirmed', 'declined');--> statement-breakpoint
CREATE TYPE "public"."measure_task_status" AS ENUM('open', 'in_progress', 'done');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measure_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measure_id" uuid NOT NULL,
	"title" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"location" text,
	"note" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measure_participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measure_id" uuid NOT NULL,
	"player_id" uuid,
	"user_id" uuid,
	"function" text,
	"status" "measure_participant_status" DEFAULT 'invited' NOT NULL,
	"answered_by_user_id" uuid,
	"answered_at" timestamp with time zone,
	CONSTRAINT "measure_participants_one_ck" CHECK (("measure_participants"."player_id" IS NULL) <> ("measure_participants"."user_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measure_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"measure_id" uuid NOT NULL,
	"title" text NOT NULL,
	"assignee_user_id" uuid,
	"due_on" date,
	"status" "measure_task_status" DEFAULT 'open' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measure_teams" (
	"measure_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	CONSTRAINT "measure_teams_measure_id_team_id_pk" PRIMARY KEY("measure_id","team_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"title" text NOT NULL,
	"kind" "measure_kind" NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"location" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_events" ADD CONSTRAINT "measure_events_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "public"."measures"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_participants" ADD CONSTRAINT "measure_participants_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "public"."measures"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_participants" ADD CONSTRAINT "measure_participants_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_participants" ADD CONSTRAINT "measure_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_participants" ADD CONSTRAINT "measure_participants_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_tasks" ADD CONSTRAINT "measure_tasks_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "public"."measures"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_tasks" ADD CONSTRAINT "measure_tasks_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_teams" ADD CONSTRAINT "measure_teams_measure_id_measures_id_fk" FOREIGN KEY ("measure_id") REFERENCES "public"."measures"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measure_teams" ADD CONSTRAINT "measure_teams_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measures" ADD CONSTRAINT "measures_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measures" ADD CONSTRAINT "measures_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_events_measure_idx" ON "measure_events" USING btree ("measure_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measure_participants_player_uq" ON "measure_participants" USING btree ("measure_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measure_participants_user_uq" ON "measure_participants" USING btree ("measure_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_participants_player_idx" ON "measure_participants" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_participants_user_idx" ON "measure_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_tasks_measure_idx" ON "measure_tasks" USING btree ("measure_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_tasks_assignee_idx" ON "measure_tasks" USING btree ("assignee_user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measure_teams_team_idx" ON "measure_teams" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measures_club_start_idx" ON "measures" USING btree ("club_id","starts_on");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measures_id_club_uq" ON "measures" USING btree ("id","club_id");