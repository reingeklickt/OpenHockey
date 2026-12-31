CREATE TABLE "player_passes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"association" text NOT NULL,
	"number" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_passes_range_ck" CHECK ("player_passes"."valid_to" >= "player_passes"."valid_from")
);
--> statement-breakpoint
ALTER TABLE "player_passes" ADD CONSTRAINT "player_passes_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_passes" ADD CONSTRAINT "player_passes_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_passes" ADD CONSTRAINT "player_passes_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "player_passes_club_number_uq" ON "player_passes" USING btree ("club_id",lower("association"),lower("number"));--> statement-breakpoint
CREATE INDEX "player_passes_player_idx" ON "player_passes" USING btree ("player_id");