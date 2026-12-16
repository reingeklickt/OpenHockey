CREATE TYPE "public"."events_scope" AS ENUM('all', 'nominated');--> statement-breakpoint
CREATE TYPE "public"."membership_kind" AS ENUM('primary', 'secondary', 'guest');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "event_nominations" (
	"event_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"nominated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_nominations_event_id_player_id_pk" PRIMARY KEY("event_id","player_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_subgroup_members" (
	"subgroup_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	CONSTRAINT "team_subgroup_members_subgroup_id_player_id_pk" PRIMARY KEY("subgroup_id","player_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_subgroups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"team_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "announcement_targets" ADD COLUMN "subgroup_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "subgroup_id" uuid;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD COLUMN "kind" "membership_kind" DEFAULT 'primary' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD COLUMN "position" "player_position";--> statement-breakpoint
ALTER TABLE "team_memberships" ADD COLUMN "events_scope" "events_scope" DEFAULT 'all' NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "event_nominations" ADD CONSTRAINT "event_nominations_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "event_nominations" ADD CONSTRAINT "event_nominations_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "event_nominations" ADD CONSTRAINT "event_nominations_nominated_by_users_id_fk" FOREIGN KEY ("nominated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_subgroup_members" ADD CONSTRAINT "team_subgroup_members_subgroup_id_team_subgroups_id_fk" FOREIGN KEY ("subgroup_id") REFERENCES "public"."team_subgroups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_subgroup_members" ADD CONSTRAINT "team_subgroup_members_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_subgroups" ADD CONSTRAINT "team_subgroups_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_subgroups" ADD CONSTRAINT "team_subgroups_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_subgroups" ADD CONSTRAINT "team_subgroups_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "event_nominations_player_idx" ON "event_nominations" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_subgroup_members_player_idx" ON "team_subgroup_members" USING btree ("player_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_subgroups_team_idx" ON "team_subgroups" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "team_subgroups_id_team_uq" ON "team_subgroups" USING btree ("id","team_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "team_subgroups_id_club_uq" ON "team_subgroups" USING btree ("id","club_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_subgroup_club_fk" FOREIGN KEY ("subgroup_id","club_id") REFERENCES "public"."team_subgroups"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "events" ADD CONSTRAINT "events_subgroup_team_fk" FOREIGN KEY ("subgroup_id","team_id") REFERENCES "public"."team_subgroups"("id","team_id") ON DELETE SET NULL ("subgroup_id") ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_targets_subgroup_idx" ON "announcement_targets" USING btree ("subgroup_id");--> statement-breakpoint
-- M14: Teilgruppen-Namen je Team eindeutig.
CREATE UNIQUE INDEX IF NOT EXISTS "team_subgroups_team_name_uq" ON "team_subgroups" ("team_id", lower(trim("name")));--> statement-breakpoint
ALTER TABLE "team_subgroups" ADD CONSTRAINT "team_subgroups_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 60);--> statement-breakpoint
-- M14: Mitteilungsziel ist höchstens eines von Team, Gruppe, Teilgruppe.
ALTER TABLE "announcement_targets" DROP CONSTRAINT IF EXISTS "announcement_targets_one_ck";--> statement-breakpoint
ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_one_ck" CHECK (num_nonnulls("team_id", "group_id", "subgroup_id") <= 1);--> statement-breakpoint
-- M14 Altbestand: überlappen zwei Mitgliedschaften eines Spielers, bleibt die ältere Stammteam, die anderen werden Zweitteam
-- mit allen Terminen. So ändert sich für niemanden, welche Termine er bekommt.
UPDATE "team_memberships" m SET "kind" = 'secondary', "events_scope" = 'all'
WHERE EXISTS (
  SELECT 1 FROM "team_memberships" o
  WHERE o."player_id" = m."player_id" AND o."id" <> m."id"
    AND tstzrange(o."valid_from", o."valid_to", '[)') && tstzrange(m."valid_from", m."valid_to", '[)')
    AND (o."valid_from" < m."valid_from" OR (o."valid_from" = m."valid_from" AND o."id" < m."id"))
);--> statement-breakpoint
-- Danach höchstens ein gleichzeitiges Stammteam je Spieler.
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_one_primary" EXCLUDE USING gist (
  "player_id" WITH =, tstzrange("valid_from", "valid_to", '[)') WITH &&
) WHERE ("kind" = 'primary');
