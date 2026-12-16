CREATE UNIQUE INDEX IF NOT EXISTS "groups_id_club_uq" ON "groups" USING btree ("id","club_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_reads" (
	"announcement_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "announcement_reads_announcement_id_user_id_pk" PRIMARY KEY("announcement_id","user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"announcement_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid,
	"group_id" uuid
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"author_user_id" uuid,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"client_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"poll_question" text,
	"poll_multi" boolean DEFAULT false NOT NULL,
	"poll_anonymous" boolean DEFAULT false NOT NULL,
	"poll_closes_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "poll_ballots" (
	"announcement_id" uuid NOT NULL,
	"voter_key" text NOT NULL,
	"answered_by_user_id" uuid,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "poll_ballots_announcement_id_voter_key_pk" PRIMARY KEY("announcement_id","voter_key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "poll_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"announcement_id" uuid NOT NULL,
	"label" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"anonymous_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "poll_reminder_runs" (
	"announcement_id" uuid PRIMARY KEY NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "poll_votes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"option_id" uuid NOT NULL,
	"voter_key" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "helper_tasks" ADD COLUMN "group_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "announcements_id_club_uq" ON "announcements" USING btree ("id","club_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_reads" ADD CONSTRAINT "announcement_reads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_ann_club_fk" FOREIGN KEY ("announcement_id","club_id") REFERENCES "public"."announcements"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_group_club_fk" FOREIGN KEY ("group_id","club_id") REFERENCES "public"."groups"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcements" ADD CONSTRAINT "announcements_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "announcements" ADD CONSTRAINT "announcements_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_ballots" ADD CONSTRAINT "poll_ballots_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_ballots" ADD CONSTRAINT "poll_ballots_answered_by_user_id_users_id_fk" FOREIGN KEY ("answered_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_options" ADD CONSTRAINT "poll_options_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_reminder_runs" ADD CONSTRAINT "poll_reminder_runs_announcement_id_announcements_id_fk" FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "poll_votes" ADD CONSTRAINT "poll_votes_option_id_poll_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."poll_options"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_reads_user_idx" ON "announcement_reads" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_targets_ann_idx" ON "announcement_targets" USING btree ("announcement_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_targets_team_idx" ON "announcement_targets" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_targets_group_idx" ON "announcement_targets" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcements_club_created_idx" ON "announcements" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "announcements_client_uq" ON "announcements" USING btree ("author_user_id","client_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "poll_options_ann_idx" ON "poll_options" USING btree ("announcement_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "poll_votes_option_idx" ON "poll_votes" USING btree ("option_id");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "helper_tasks" ADD CONSTRAINT "helper_tasks_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "helper_tasks_group_idx" ON "helper_tasks" USING btree ("group_id") WHERE "helper_tasks"."group_id" IS NOT NULL;--> statement-breakpoint
-- M12: Ein Ziel ist Team ODER Gruppe ODER (beide leer) der ganze Verein.
ALTER TABLE "announcement_targets" ADD CONSTRAINT "announcement_targets_one_ck" CHECK (NOT ("team_id" IS NOT NULL AND "group_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "poll_options" ADD CONSTRAINT "poll_options_count_ck" CHECK ("anonymous_count" >= 0);--> statement-breakpoint
ALTER TABLE "poll_ballots" ADD CONSTRAINT "poll_ballots_key_ck" CHECK ("voter_key" ~ '^[pu]:[0-9a-f-]{36}$');
