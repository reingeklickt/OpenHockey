CREATE TABLE IF NOT EXISTS "competitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"season_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "game_lineups" (
	"game_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"line" integer,
	"slot" text NOT NULL,
	"dressed" boolean DEFAULT true NOT NULL,
	"goalie_order" integer,
	CONSTRAINT "game_lineups_game_id_player_id_pk" PRIMARY KEY("game_id","player_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"competition_id" uuid,
	"opponent" text NOT NULL,
	"home" boolean,
	"starts_at" timestamp with time zone,
	"periods" integer DEFAULT 3 NOT NULL,
	"period_minutes" integer DEFAULT 20 NOT NULL,
	"overtime_minutes" integer,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"goals_for" integer,
	"goals_against" integer,
	"score_source" text DEFAULT 'events' NOT NULL,
	"overtime" text,
	"external_id" text,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "competitions_team_idx" ON "competitions" USING btree ("team_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "competitions_id_club_uq" ON "competitions" USING btree ("id","club_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_lineups_player_idx" ON "game_lineups" USING btree ("player_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "games_event_idx" ON "games" USING btree ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "games_team_status_idx" ON "games" USING btree ("team_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "games_competition_idx" ON "games" USING btree ("competition_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "games_id_club_uq" ON "games" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "games_external_uq" ON "games" USING btree ("club_id","source","external_id") WHERE "games"."external_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "events_id_team_uq" ON "events" USING btree ("id","team_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "players_id_club_uq" ON "players" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seasons_id_club_uq" ON "seasons" USING btree ("id","club_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "competitions" ADD CONSTRAINT "competitions_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "competitions" ADD CONSTRAINT "competitions_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "competitions" ADD CONSTRAINT "competitions_season_club_fk" FOREIGN KEY ("season_id","club_id") REFERENCES "public"."seasons"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_lineups" ADD CONSTRAINT "game_lineups_game_club_fk" FOREIGN KEY ("game_id","club_id") REFERENCES "public"."games"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_lineups" ADD CONSTRAINT "game_lineups_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "games" ADD CONSTRAINT "games_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "games" ADD CONSTRAINT "games_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "games" ADD CONSTRAINT "games_event_team_fk" FOREIGN KEY ("event_id","team_id") REFERENCES "public"."events"("id","team_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "games" ADD CONSTRAINT "games_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "games" ADD CONSTRAINT "games_competition_club_fk" FOREIGN KEY ("competition_id","club_id") REFERENCES "public"."competitions"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_kind_chk" CHECK ("kind" IN ('league','cup','tournament','friendly'));
--> statement-breakpoint
ALTER TABLE "competitions" ADD CONSTRAINT "competitions_name_chk" CHECK (char_length("name") BETWEEN 1 AND 80);
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_opponent_chk" CHECK (char_length("opponent") BETWEEN 1 AND 80);
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_periods_chk" CHECK ("periods" BETWEEN 1 AND 5 AND "period_minutes" BETWEEN 5 AND 30);
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_overtime_minutes_chk" CHECK ("overtime_minutes" IS NULL OR "overtime_minutes" BETWEEN 1 AND 20);
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_status_chk" CHECK ("status" IN ('scheduled','live','final','cancelled'));
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_score_source_chk" CHECK ("score_source" IN ('events','manual'));
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_overtime_chk" CHECK ("overtime" IS NULL OR "overtime" IN ('ot','so'));
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_goals_chk" CHECK (("goals_for" IS NULL OR "goals_for" BETWEEN 0 AND 99) AND ("goals_against" IS NULL OR "goals_against" BETWEEN 0 AND 99));
--> statement-breakpoint
ALTER TABLE "games" ADD CONSTRAINT "games_source_chk" CHECK ("source" IN ('manual','import'));
--> statement-breakpoint
ALTER TABLE "game_lineups" ADD CONSTRAINT "game_lineups_slot_chk" CHECK ("slot" IN ('LW','C','RW','LD','RD','G','X'));
--> statement-breakpoint
ALTER TABLE "game_lineups" ADD CONSTRAINT "game_lineups_line_chk" CHECK ("line" IS NULL OR "line" BETWEEN 1 AND 4);
--> statement-breakpoint
ALTER TABLE "game_lineups" ADD CONSTRAINT "game_lineups_goalie_chk" CHECK (("slot" = 'G') = ("goalie_order" IS NOT NULL) AND ("goalie_order" IS NULL OR "goalie_order" BETWEEN 1 AND 2) AND ("slot" NOT IN ('G','X') OR "line" IS NULL) AND ("slot" IN ('G','X') OR "line" IS NOT NULL));
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "game_lineups_spot_uq" ON "game_lineups" ("game_id","line","slot") WHERE "slot" NOT IN ('G','X');
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "game_lineups_goalie_uq" ON "game_lineups" ("game_id","goalie_order") WHERE "goalie_order" IS NOT NULL;
