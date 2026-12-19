CREATE TABLE IF NOT EXISTS "metric_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"age_from" integer NOT NULL,
	"age_to" integer NOT NULL,
	"value" numeric NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "test_settings" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"player_visibility" text DEFAULT 'own' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_settings" ADD CONSTRAINT "test_settings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_settings" ADD CONSTRAINT "test_settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "test_settings" ADD CONSTRAINT "test_settings_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "metric_targets_metric_idx" ON "metric_targets" USING btree ("metric_id");--> statement-breakpoint
ALTER TABLE "test_settings" ADD CONSTRAINT "test_settings_visibility_ck" CHECK ("player_visibility" IN ('own','team'));--> statement-breakpoint
ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_age_ck" CHECK ("age_from" BETWEEN 4 AND 99 AND "age_to" BETWEEN 4 AND 99 AND "age_from" <= "age_to");--> statement-breakpoint
ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_label_ck" CHECK ("label" IS NULL OR char_length("label") BETWEEN 1 AND 40);
