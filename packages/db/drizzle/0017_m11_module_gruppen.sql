CREATE TYPE "public"."group_visibility" AS ENUM('group', 'team', 'club');--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "club_modules" (
	"club_id" uuid NOT NULL,
	"module_id" text NOT NULL,
	"enabled" boolean NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" uuid,
	CONSTRAINT "club_modules_club_id_module_id_pk" PRIMARY KEY("club_id","module_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_functions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"function_id" uuid,
	"action" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "group_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"function_id" uuid,
	"valid_from" timestamp with time zone DEFAULT now() NOT NULL,
	"valid_to" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"visibility" "group_visibility" DEFAULT 'group' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "teams_id_club_uq" ON "teams" USING btree ("id","club_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "club_modules" ADD CONSTRAINT "club_modules_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "club_modules" ADD CONSTRAINT "club_modules_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_functions" ADD CONSTRAINT "group_functions_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_grants" ADD CONSTRAINT "group_grants_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_grants" ADD CONSTRAINT "group_grants_function_id_group_functions_id_fk" FOREIGN KEY ("function_id") REFERENCES "public"."group_functions"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_members" ADD CONSTRAINT "group_members_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_members" ADD CONSTRAINT "group_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "group_members" ADD CONSTRAINT "group_members_function_id_group_functions_id_fk" FOREIGN KEY ("function_id") REFERENCES "public"."group_functions"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "groups" ADD CONSTRAINT "groups_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "groups" ADD CONSTRAINT "groups_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_functions_group_idx" ON "group_functions" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_grants_group_idx" ON "group_grants" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_members_user_idx" ON "group_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_members_group_idx" ON "group_members" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "groups_club_idx" ON "groups" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "groups_team_idx" ON "groups" USING btree ("team_id");--> statement-breakpoint--> statement-breakpoint
ALTER TABLE "person_profiles" ADD COLUMN IF NOT EXISTS "share_in_org" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Kalender-Abo zieht in den Modulschalter um (M6-Schalter club_settings.calendar_feeds_enabled). Nur eingeschaltete Vereine brauchen eine Zeile.
INSERT INTO "club_modules" ("club_id", "module_id", "enabled") SELECT "club_id", 'calendar_feed', true FROM "club_settings" WHERE "calendar_feeds_enabled" = true ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "club_settings" DROP COLUMN IF EXISTS "calendar_feeds_enabled";--> statement-breakpoint
-- Gruppenname je Verein bzw. Team eindeutig (ohne Groß/Klein). NULLS NOT DISTINCT: zwei Vereinsgruppen (team_id NULL) mit gleichem Namen sind auch doppelt.
CREATE UNIQUE INDEX IF NOT EXISTS "groups_name_uq" ON "groups" ("club_id", "team_id", lower("name")) NULLS NOT DISTINCT;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "group_functions_name_uq" ON "group_functions" ("group_id", lower("name"));--> statement-breakpoint
-- Funktion muss zur selben Gruppe gehören (Mitglied und Bündel).
CREATE UNIQUE INDEX IF NOT EXISTS "group_functions_id_group_uq" ON "group_functions" ("id", "group_id");--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_function_group_fk" FOREIGN KEY ("function_id", "group_id") REFERENCES "group_functions"("id", "group_id") ON DELETE SET NULL ("function_id");--> statement-breakpoint
ALTER TABLE "group_grants" ADD CONSTRAINT "group_grants_function_group_fk" FOREIGN KEY ("function_id", "group_id") REFERENCES "group_functions"("id", "group_id") ON DELETE CASCADE;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "group_grants_uq" ON "group_grants" ("group_id", "function_id", "action") NULLS NOT DISTINCT;--> statement-breakpoint
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_dates_ck" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");--> statement-breakpoint
-- Keine überlappenden Amtszeiten derselben Person in derselben Funktion (ohne Funktion zählt als eigene „Funktion“).
ALTER TABLE "group_members" ADD CONSTRAINT "group_members_no_overlap" EXCLUDE USING gist (
  "group_id" WITH =, "user_id" WITH =, (coalesce("function_id", '00000000-0000-0000-0000-000000000000'::uuid)) WITH =, tstzrange("valid_from", "valid_to") WITH &&
);--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE "group_functions" ADD CONSTRAINT "group_functions_name_ck" CHECK (length(trim("name")) BETWEEN 1 AND 80);--> statement-breakpoint
-- Eine Quelle für „gehört zum Verein“ (auth.guard clubsOfUser und club-leave personInClub lesen hieraus).
CREATE OR REPLACE VIEW "club_people" AS
  SELECT "user_id", "club_id" FROM "club_roles"
  UNION SELECT sa."user_id", t."club_id" FROM "staff_assignments" sa JOIN "teams" t ON t."id" = sa."team_id"
  UNION SELECT l."parent_user_id", p."club_id" FROM "parent_player_links" l JOIN "players" p ON p."id" = l."player_id"
    WHERE l."valid_to" IS NULL OR l."valid_to" > now()
  UNION SELECT "user_id", "club_id" FROM "players" WHERE "user_id" IS NOT NULL
  UNION SELECT m."user_id", g."club_id" FROM "group_members" m JOIN "groups" g ON g."id" = m."group_id"
    WHERE m."valid_from" <= now() AND (m."valid_to" IS NULL OR m."valid_to" > now());
