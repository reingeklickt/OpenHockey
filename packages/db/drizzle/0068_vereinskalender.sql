CREATE TABLE "office_calendar_events" (
	"calendar_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"remote_id" text,
	"content_hash" text NOT NULL,
	CONSTRAINT "office_calendar_events_calendar_id_event_id_pk" PRIMARY KEY("calendar_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "office_calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"calendar_id" text NOT NULL,
	"account_subject" text NOT NULL,
	"account_label" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"locale" text DEFAULT 'de' NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"connected_by" uuid,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"pending" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"failing_since" timestamp with time zone,
	"notified_at" timestamp with time zone,
	CONSTRAINT "office_calendars_error" CHECK ("office_calendars"."last_error" IN ('reauth', 'unavailable', 'gone'))
);
--> statement-breakpoint
ALTER TABLE "office_states" DROP CONSTRAINT "office_states_purpose";--> statement-breakpoint
ALTER TABLE "office_calendar_events" ADD CONSTRAINT "office_calendar_events_calendar_id_office_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."office_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_calendars" ADD CONSTRAINT "office_calendars_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_calendars" ADD CONSTRAINT "office_calendars_account_fk" FOREIGN KEY ("club_id","provider") REFERENCES "public"."office_accounts"("club_id","provider") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "office_calendars_provider_idx" ON "office_calendars" USING btree ("club_id","provider");--> statement-breakpoint
CREATE INDEX "office_calendars_due_idx" ON "office_calendars" USING btree ("next_sync_at");--> statement-breakpoint
ALTER TABLE "office_states" ADD CONSTRAINT "office_states_purpose" CHECK (("office_states"."purpose" = 'login' AND "office_states"."user_id" IS NULL) OR ("office_states"."purpose" IN ('link', 'calendar') AND "office_states"."user_id" IS NOT NULL));