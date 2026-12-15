CREATE TYPE "public"."loan_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "player_loans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"direction" "loan_direction" NOT NULL,
	"other_club" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "former_review_months" integer;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_loans" ADD CONSTRAINT "player_loans_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "player_loans" ADD CONSTRAINT "player_loans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "player_loans_player_idx" ON "player_loans" USING btree ("player_id");--> statement-breakpoint
ALTER TABLE "player_loans" ADD CONSTRAINT "player_loans_dates_ck" CHECK ("ends_on" >= "starts_on");--> statement-breakpoint
ALTER TABLE "player_loans" ADD CONSTRAINT "player_loans_no_overlap" EXCLUDE USING gist ("player_id" WITH =, daterange("starts_on", "ends_on", '[]') WITH &&);--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_former_review_ck" CHECK ("former_review_months" IS NULL OR "former_review_months" BETWEEN 6 AND 120);
