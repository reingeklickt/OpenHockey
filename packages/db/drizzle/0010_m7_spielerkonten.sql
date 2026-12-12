CREATE TABLE IF NOT EXISTS "age_limit_notices" (
	"player_id" uuid NOT NULL,
	"limit_date" date NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "age_limit_notices" ADD CONSTRAINT "age_limit_notices_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "age_limit_notices_uq" ON "age_limit_notices" USING btree ("player_id","limit_date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "players_club_user_uq" ON "players" USING btree ("club_id","user_id") WHERE "players"."user_id" is not null;