CREATE TABLE IF NOT EXISTS "reminder_runs" (
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"skipped" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "reminder_rsvp_hours" integer DEFAULT 48 NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "reminder_helper_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "reminder_open_hours" integer DEFAULT 72 NOT NULL;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "helper_signups" ADD COLUMN "offered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "notify_reminders" boolean DEFAULT true NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reminder_runs" ADD CONSTRAINT "reminder_runs_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reminder_runs_uq" ON "reminder_runs" USING btree ("event_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_start_status_idx" ON "events" USING btree ("starts_at") WHERE "events"."status" = 'planned';--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_reminder_hours" CHECK ("reminder_rsvp_hours" BETWEEN 0 AND 336 AND "reminder_helper_hours" BETWEEN 0 AND 336 AND "reminder_open_hours" BETWEEN 0 AND 336);
--> statement-breakpoint
ALTER TABLE "reminder_runs" ADD CONSTRAINT "reminder_runs_kind" CHECK ("kind" IN ('reminder_rsvp', 'reminder_helper', 'reminder_open'));
