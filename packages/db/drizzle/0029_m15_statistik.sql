CREATE TABLE IF NOT EXISTS "team_stat_settings" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"captured" text[] DEFAULT '{}'::text[] NOT NULL,
	"shown_metrics" text[] DEFAULT '{}'::text[] NOT NULL,
	"player_visibility" text DEFAULT 'own' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_stat_settings" ADD CONSTRAINT "team_stat_settings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_stat_settings" ADD CONSTRAINT "team_stat_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "team_stat_settings" ADD CONSTRAINT "team_stat_settings_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "team_stat_settings" ADD CONSTRAINT "team_stat_settings_visibility_ck" CHECK ("player_visibility" in ('own','team'));--> statement-breakpoint
ALTER TABLE "team_stat_settings" ADD CONSTRAINT "team_stat_settings_sizes_ck" CHECK (cardinality("captured") <= 40 and cardinality("shown_metrics") <= 80);
