ALTER TABLE "measurements" ADD COLUMN "external_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measurements_external_uq" ON "measurements" USING btree ("metric_id","player_id","source","external_id") WHERE "measurements"."external_id" is not null;--> statement-breakpoint
ALTER TABLE "measurements" DROP CONSTRAINT IF EXISTS "measurements_source_chk";--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_source_chk" CHECK ("source" IN ('manual','adapter','device','survey','derived') OR "source" ~ '^adapter:[a-z0-9_]+$');
