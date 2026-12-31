CREATE TABLE "connection_game_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"remote_game_id" text NOT NULL,
	"team_id" uuid NOT NULL,
	"team_link_id" uuid,
	"game_id" uuid,
	"accepted" jsonb,
	"proposal_kind" text,
	"proposal" jsonb,
	"dismissed_kind" text,
	"dismissed" jsonb,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_game_links_kind_chk" CHECK ("connection_game_links"."proposal_kind" in ('new', 'changed', 'cancelled', 'missing') and "connection_game_links"."dismissed_kind" in ('new', 'changed', 'cancelled', 'missing')),
	CONSTRAINT "connection_game_links_proposal_chk" CHECK (("connection_game_links"."proposal" is not null) = ("connection_game_links"."proposal_kind" is not null and "connection_game_links"."proposal_kind" <> 'missing'))
);
--> statement-breakpoint
CREATE TABLE "connection_team_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"remote_competition_id" text NOT NULL,
	"remote_team_id" text NOT NULL,
	"label" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"name" text NOT NULL,
	"credentials_enc" text NOT NULL,
	"credentials_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_on" date,
	"enabled" boolean DEFAULT false NOT NULL,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_try_at" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"failing_since" timestamp with time zone,
	"notified_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_error_chk" CHECK ("connections"."last_error" in ('reauth', 'unavailable'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "connection_team_links_id_club_uq" ON "connection_team_links" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "connections_id_club_uq" ON "connections" USING btree ("id","club_id");
--> statement-breakpoint
ALTER TABLE "connection_game_links" ADD CONSTRAINT "connection_game_links_connection_fk" FOREIGN KEY ("connection_id","club_id") REFERENCES "public"."connections"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connection_game_links" ADD CONSTRAINT "connection_game_links_team_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connection_game_links" ADD CONSTRAINT "connection_game_links_team_link_fk" FOREIGN KEY ("team_link_id","club_id") REFERENCES "public"."connection_team_links"("id","club_id") ON DELETE SET NULL ("team_link_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connection_game_links" ADD CONSTRAINT "connection_game_links_game_fk" FOREIGN KEY ("game_id","club_id") REFERENCES "public"."games"("id","club_id") ON DELETE SET NULL ("game_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connection_team_links" ADD CONSTRAINT "connection_team_links_connection_fk" FOREIGN KEY ("connection_id","club_id") REFERENCES "public"."connections"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connection_team_links" ADD CONSTRAINT "connection_team_links_team_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "connection_game_links_uq" ON "connection_game_links" USING btree ("connection_id","remote_game_id","team_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "connection_game_links_game_uq" ON "connection_game_links" USING btree ("connection_id","game_id");
--> statement-breakpoint
CREATE INDEX "connection_game_links_game_idx" ON "connection_game_links" USING btree ("game_id");
--> statement-breakpoint
CREATE INDEX "connection_game_links_open_idx" ON "connection_game_links" USING btree ("team_id") WHERE "connection_game_links"."proposal_kind" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "connection_team_links_uq" ON "connection_team_links" USING btree ("connection_id","team_id","remote_competition_id","remote_team_id");
--> statement-breakpoint
CREATE INDEX "connection_team_links_team_idx" ON "connection_team_links" USING btree ("team_id");
--> statement-breakpoint
CREATE INDEX "connections_club_idx" ON "connections" USING btree ("club_id");
--> statement-breakpoint
CREATE INDEX "connections_due_idx" ON "connections" USING btree ("next_sync_at") WHERE "connections"."enabled";
