ALTER TABLE "club_settings" ADD COLUMN "consent_text" text;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "consent_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "consents" ADD COLUMN "text_version" integer;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "previous_team_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "teams" ADD CONSTRAINT "teams_previous_team_id_teams_id_fk" FOREIGN KEY ("previous_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "consents_player_idx" ON "consents" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "teams_season_previous_uq" ON "teams" USING btree ("season_id","previous_team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "teams_club_idx" ON "teams" USING btree ("club_id");--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_valid_range" CHECK ("end_date" > "start_date");
--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_no_overlap"
  EXCLUDE USING gist ("club_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "players_identity_uq" ON "players" ("club_id", lower("first_name"), lower("last_name"), "birth_date") WHERE "anonymized_at" IS NULL;
