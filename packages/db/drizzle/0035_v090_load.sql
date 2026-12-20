CREATE TABLE IF NOT EXISTS "load_settings" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"method" text DEFAULT 'ewma' NOT NULL,
	"low" numeric DEFAULT '0.8' NOT NULL,
	"high" numeric DEFAULT '1.3' NOT NULL,
	"very_high" numeric DEFAULT '1.5' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "load_settings_method_chk" CHECK ("load_settings"."method" in ('ewma', 'rolling'))
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "load_settings" ADD CONSTRAINT "load_settings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "load_settings" ADD CONSTRAINT "load_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "load_settings" ADD CONSTRAINT "load_settings_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
