CREATE TABLE IF NOT EXISTS "areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
DROP INDEX IF EXISTS "staff_uq";--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "area_id" uuid;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD COLUMN "valid_from" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD COLUMN "valid_to" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "area_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "areas" ADD CONSTRAINT "areas_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "areas_club_idx" ON "areas" USING btree ("club_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "areas_id_club_uq" ON "areas" USING btree ("id","club_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "groups" ADD CONSTRAINT "groups_area_club_fk" FOREIGN KEY ("area_id","club_id") REFERENCES "public"."areas"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "teams" ADD CONSTRAINT "teams_area_club_fk" FOREIGN KEY ("area_id","club_id") REFERENCES "public"."areas"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "groups_area_idx" ON "groups" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_user_idx" ON "staff_assignments" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_team_idx" ON "staff_assignments" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "teams_area_idx" ON "teams" USING btree ("area_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "areas_club_name_uq" ON "areas" ("club_id", lower(trim("name")));--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_team_or_area" CHECK (num_nonnulls("team_id", "area_id") <= 1);--> statement-breakpoint
UPDATE "staff_assignments" sa SET "valid_from" = LEAST(s."start_date"::timestamptz, sa."valid_from") FROM "teams" t JOIN "seasons" s ON s."id" = t."season_id" WHERE t."id" = sa."team_id";--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_valid_range" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_no_overlap" EXCLUDE USING gist (
  "user_id" WITH =, "team_id" WITH =, "role" WITH =, tstzrange("valid_from", "valid_to", '[)') WITH &&
);
--> statement-breakpoint
-- M14: Beendeter Trainerstab zählt nicht mehr zum Verein (geplanter schon, damit die Person ihr künftiges Team sieht).
CREATE OR REPLACE VIEW "club_people" AS
  SELECT "user_id", "club_id" FROM "club_roles"
  UNION SELECT sa."user_id", t."club_id" FROM "staff_assignments" sa JOIN "teams" t ON t."id" = sa."team_id"
    WHERE sa."valid_to" IS NULL OR sa."valid_to" > now()
  UNION SELECT l."parent_user_id", p."club_id" FROM "parent_player_links" l JOIN "players" p ON p."id" = l."player_id"
    WHERE l."valid_to" IS NULL OR l."valid_to" > now()
  UNION SELECT "user_id", "club_id" FROM "players" WHERE "user_id" IS NOT NULL
  UNION SELECT m."user_id", g."club_id" FROM "group_members" m JOIN "groups" g ON g."id" = m."group_id"
    WHERE m."valid_from" <= now() AND (m."valid_to" IS NULL OR m."valid_to" > now());
--> statement-breakpoint
-- M14: Gruppennamen eindeutig je Verein, Team UND Bereich (Bereichsgruppe „Jugendleitung“ neben Vereinsgruppe gleichen Namens erlaubt).
DROP INDEX IF EXISTS "groups_name_uq";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "groups_name_uq" ON "groups" ("club_id", "team_id", "area_id", lower("name")) NULLS NOT DISTINCT;
