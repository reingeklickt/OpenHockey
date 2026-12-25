ALTER TABLE "metric_definitions" ADD COLUMN "prescribed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD COLUMN "age_from" integer;--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD COLUMN "age_to" integer;--> statement-breakpoint
ALTER TABLE "test_programs" ADD COLUMN "prescribed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_age_chk" CHECK (("metric_definitions"."age_from" IS NULL) = ("metric_definitions"."age_to" IS NULL) AND ("metric_definitions"."age_from" IS NULL OR "metric_definitions"."age_from" <= "metric_definitions"."age_to"));