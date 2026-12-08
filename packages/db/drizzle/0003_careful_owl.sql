CREATE TABLE IF NOT EXISTS "availability_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"until_date" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"cleared_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "carpool_riders" (
	"carpool_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "carpools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"driver_user_id" uuid NOT NULL,
	"seats" integer NOT NULL,
	"departure_place" text NOT NULL,
	"departs_at" timestamp with time zone NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "helper_signups" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"for_player_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "helper_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"slots" integer DEFAULT 1 NOT NULL,
	"note" text,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "transfer_requests" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "transfer_requests" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "transfer_requests" ADD COLUMN "effective_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "availability_notices" ADD CONSTRAINT "availability_notices_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "availability_notices" ADD CONSTRAINT "availability_notices_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "carpool_riders" ADD CONSTRAINT "carpool_riders_carpool_id_carpools_id_fk" FOREIGN KEY ("carpool_id") REFERENCES "public"."carpools"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "carpool_riders" ADD CONSTRAINT "carpool_riders_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "carpool_riders" ADD CONSTRAINT "carpool_riders_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "carpools" ADD CONSTRAINT "carpools_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "carpools" ADD CONSTRAINT "carpools_driver_user_id_users_id_fk" FOREIGN KEY ("driver_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_signups" ADD CONSTRAINT "helper_signups_task_id_helper_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."helper_tasks"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_signups" ADD CONSTRAINT "helper_signups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_signups" ADD CONSTRAINT "helper_signups_for_player_id_players_id_fk" FOREIGN KEY ("for_player_id") REFERENCES "public"."players"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_tasks" ADD CONSTRAINT "helper_tasks_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_tasks" ADD CONSTRAINT "helper_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "availability_player_idx" ON "availability_notices" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "carpool_riders_uq" ON "carpool_riders" USING btree ("carpool_id","player_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "carpools_event_idx" ON "carpools" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "helper_signups_uq" ON "helper_signups" USING btree ("task_id","user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "helper_tasks_event_idx" ON "helper_tasks" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "availability_active_uq" ON "availability_notices" ("player_id") WHERE "cleared_at" IS NULL;--> statement-breakpoint
ALTER TABLE "helper_tasks" ADD CONSTRAINT "helper_tasks_slots" CHECK ("slots" BETWEEN 1 AND 50);--> statement-breakpoint
ALTER TABLE "carpools" ADD CONSTRAINT "carpools_seats" CHECK ("seats" BETWEEN 1 AND 8);--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_open_uq" ON "transfer_requests" ("player_id","to_team_id") WHERE "status" = 'requested';
