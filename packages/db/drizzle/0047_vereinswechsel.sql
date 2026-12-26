CREATE TABLE IF NOT EXISTS "player_club_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"direction" "loan_direction" NOT NULL,
	"other_club" text NOT NULL,
	"transferred_on" date NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "transfer_from" date;--> statement-breakpoint
ALTER TABLE "seasons" ADD COLUMN "transfer_to" date;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_club_transfers" ADD CONSTRAINT "player_club_transfers_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_club_transfers" ADD CONSTRAINT "player_club_transfers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "player_club_transfers_uq" ON "player_club_transfers" USING btree ("player_id","direction","transferred_on");--> statement-breakpoint
ALTER TABLE "seasons" ADD CONSTRAINT "seasons_transfer_window_chk" CHECK (("transfer_from" IS NULL) = ("transfer_to" IS NULL) AND ("transfer_from" IS NULL OR "transfer_from" <= "transfer_to"));
