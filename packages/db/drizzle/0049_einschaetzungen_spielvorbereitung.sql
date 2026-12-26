CREATE TABLE IF NOT EXISTS "assessment_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"hint" text DEFAULT '' NOT NULL,
	"scale_max" integer DEFAULT 5 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessment_criteria_scale_chk" CHECK ("assessment_criteria"."scale_max" between 3 and 10)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assessment_scores" (
	"assessment_id" uuid NOT NULL,
	"criterion_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"value" integer NOT NULL,
	CONSTRAINT "assessment_scores_assessment_id_criterion_id_pk" PRIMARY KEY("assessment_id","criterion_id"),
	CONSTRAINT "assessment_scores_value_chk" CHECK ("assessment_scores"."value" between 1 and 10)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"held_on" date NOT NULL,
	"strengths" text DEFAULT '' NOT NULL,
	"goals" text DEFAULT '' NOT NULL,
	"staff_note" text DEFAULT '' NOT NULL,
	"shared_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "game_preps" (
	"game_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"opponent_notes" text DEFAULT '' NOT NULL,
	"plan" text DEFAULT '' NOT NULL,
	"team_note" text DEFAULT '' NOT NULL,
	"shared_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assessment_criteria_id_club_uq" ON "assessment_criteria" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assessments_id_club_uq" ON "assessments" USING btree ("id","club_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessment_scores" ADD CONSTRAINT "assessment_scores_assessment_club_fk" FOREIGN KEY ("assessment_id","club_id") REFERENCES "public"."assessments"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessment_scores" ADD CONSTRAINT "assessment_scores_criterion_club_fk" FOREIGN KEY ("criterion_id","club_id") REFERENCES "public"."assessment_criteria"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessments" ADD CONSTRAINT "assessments_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessments" ADD CONSTRAINT "assessments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessments" ADD CONSTRAINT "assessments_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "assessments" ADD CONSTRAINT "assessments_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_preps" ADD CONSTRAINT "game_preps_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_preps" ADD CONSTRAINT "game_preps_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_preps" ADD CONSTRAINT "game_preps_game_club_fk" FOREIGN KEY ("game_id","club_id") REFERENCES "public"."games"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "assessment_criteria_name_uq" ON "assessment_criteria" USING btree ("club_id",lower("name")) WHERE "assessment_criteria"."archived_at" is null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assessment_scores_criterion_idx" ON "assessment_scores" USING btree ("criterion_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assessments_player_idx" ON "assessments" USING btree ("player_id","held_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assessments_team_idx" ON "assessments" USING btree ("team_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assessments_held_idx" ON "assessments" USING btree ("held_on");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_preps_club_idx" ON "game_preps" USING btree ("club_id");