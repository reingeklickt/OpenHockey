-- M21 Teil A (docs/M21-Plan.md): Richtwerte mit Mindestwert, Position und Bereich; Altersbezug und Altersklassen je Verein.
ALTER TABLE "club_settings" ADD COLUMN "test_age_basis" text DEFAULT 'class' NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "age_classes" jsonb;--> statement-breakpoint
ALTER TABLE "metric_targets" ADD COLUMN "min_value" numeric;--> statement-breakpoint
ALTER TABLE "metric_targets" ADD COLUMN "position" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "metric_targets" ADD COLUMN "area_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_area_club_fk" FOREIGN KEY ("area_id","club_id") REFERENCES "public"."areas"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "metric_targets" ADD CONSTRAINT "metric_targets_position_chk" CHECK ("metric_targets"."position" in ('all', 'skater', 'goalie'));--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_test_age_basis_chk" CHECK ("club_settings"."test_age_basis" in ('class', 'day'));
