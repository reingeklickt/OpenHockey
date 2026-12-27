ALTER TABLE "load_settings" ADD COLUMN "min_days" integer DEFAULT 21 NOT NULL;--> statement-breakpoint
ALTER TABLE "load_settings" ADD CONSTRAINT "load_settings_min_days_chk" CHECK ("load_settings"."min_days" between 14 and 28);--> statement-breakpoint
-- Von Hand (#281): Ein niedrigerer Ruhepuls gilt nicht mehr als „besser“, auch in vorhandenen Vereinen. Messwerte bleiben unverändert.
UPDATE "metric_definitions" SET "better" = 'none' WHERE "template_key" IN ('vital_resting_hr', 'wellness_resting_hr') AND "better" = 'lower';
