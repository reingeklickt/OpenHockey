CREATE TABLE IF NOT EXISTS "ice_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"venue_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ice_slots" ADD CONSTRAINT "ice_slots_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "ice_slots" ADD CONSTRAINT "ice_slots_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ice_slots_venue_idx" ON "ice_slots" USING btree ("venue_id","weekday");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ice_slots_team_idx" ON "ice_slots" USING btree ("team_id");--> statement-breakpoint
ALTER TABLE "ice_slots" ADD CONSTRAINT "ice_slots_weekday_ck" CHECK ("weekday" BETWEEN 1 AND 7);--> statement-breakpoint
ALTER TABLE "ice_slots" ADD CONSTRAINT "ice_slots_time_ck" CHECK ("ends_at" > "starts_at");--> statement-breakpoint
ALTER TABLE "ice_slots" ADD CONSTRAINT "ice_slots_dates_ck" CHECK ("valid_to" IS NULL OR "valid_to" >= "valid_from");
