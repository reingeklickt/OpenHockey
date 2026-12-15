CREATE TYPE "public"."player_position" AS ENUM('goalie', 'defense', 'forward');--> statement-breakpoint
CREATE TYPE "public"."shoots" AS ENUM('left', 'right');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_numbers" (
	"team_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"number" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "body_metrics_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "self_edit_fields" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "position" "player_position";--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "shoots" "shoots";--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "height_cm" integer;--> statement-breakpoint
ALTER TABLE "players" ADD COLUMN "weight_kg" integer;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_numbers" ADD CONSTRAINT "player_numbers_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_numbers" ADD CONSTRAINT "player_numbers_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "player_numbers_pk" ON "player_numbers" USING btree ("team_id","player_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "player_numbers_team_number_uq" ON "player_numbers" USING btree ("team_id","number");--> statement-breakpoint
ALTER TABLE "player_numbers" ADD CONSTRAINT "player_numbers_range_ck" CHECK ("number" BETWEEN 0 AND 99);--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_height_ck" CHECK ("height_cm" IS NULL OR "height_cm" BETWEEN 80 AND 230);--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_weight_ck" CHECK ("weight_kg" IS NULL OR "weight_kg" BETWEEN 15 AND 150);--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_self_edit_ck" CHECK ("self_edit_fields" <@ ARRAY['position','shoots','body']::text[]);
