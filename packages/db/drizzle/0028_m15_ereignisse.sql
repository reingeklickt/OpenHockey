CREATE TABLE IF NOT EXISTS "game_event_players" (
	"event_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "game_event_players_event_id_player_id_role_pk" PRIMARY KEY("event_id","player_id","role")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "game_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"type" text NOT NULL,
	"tally_key" text,
	"side" text NOT NULL,
	"period" integer NOT NULL,
	"clock_sec" integer,
	"seq" integer NOT NULL,
	"strength" text,
	"empty_net" boolean DEFAULT false NOT NULL,
	"shot_kind" text DEFAULT 'regular' NOT NULL,
	"shot_result" text,
	"penalty_minutes" integer,
	"penalty_kind" text,
	"coincidental" boolean DEFAULT false NOT NULL,
	"opponent_number" integer,
	"source" text DEFAULT 'live' NOT NULL,
	"external_id" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "measurements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"value" numeric NOT NULL,
	"game_id" uuid,
	"event_id" uuid,
	"source" text DEFAULT 'manual' NOT NULL,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "metric_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"short" text NOT NULL,
	"unit" text,
	"value_type" text NOT NULL,
	"better" text DEFAULT 'higher' NOT NULL,
	"category" text DEFAULT 'game' NOT NULL,
	"origin" text NOT NULL,
	"positions" text[] DEFAULT '{}'::text[] NOT NULL,
	"scope" text DEFAULT 'player' NOT NULL,
	"definition" jsonb NOT NULL,
	"template_key" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "finished_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_event_players_player_idx" ON "game_event_players" USING btree ("player_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "game_events_game_idx" ON "game_events" USING btree ("game_id","recorded_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "game_events_id_club_uq" ON "game_events" USING btree ("id","club_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "measurements_player_metric_idx" ON "measurements" USING btree ("player_id","metric_id","measured_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "measurements_game_uq" ON "measurements" USING btree ("metric_id","player_id","game_id") WHERE "measurements"."game_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "metric_definitions_club_key_uq" ON "metric_definitions" USING btree ("club_id","key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "metric_definitions_id_club_uq" ON "metric_definitions" USING btree ("id","club_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_event_players" ADD CONSTRAINT "game_event_players_event_club_fk" FOREIGN KEY ("event_id","club_id") REFERENCES "public"."game_events"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_event_players" ADD CONSTRAINT "game_event_players_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_events" ADD CONSTRAINT "game_events_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "game_events" ADD CONSTRAINT "game_events_game_club_fk" FOREIGN KEY ("game_id","club_id") REFERENCES "public"."games"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "measurements" ADD CONSTRAINT "measurements_game_club_fk" FOREIGN KEY ("game_id","club_id") REFERENCES "public"."games"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_key_chk" CHECK ("key" ~ '^[a-z][a-z0-9_]{0,39}$');
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_text_chk" CHECK (char_length("name") BETWEEN 1 AND 80 AND char_length("short") BETWEEN 1 AND 8 AND ("unit" IS NULL OR char_length("unit") BETWEEN 1 AND 20));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_value_type_chk" CHECK ("value_type" IN ('count','number','time','percent','scale','bool'));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_better_chk" CHECK ("better" IN ('higher','lower','none'));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_category_chk" CHECK ("category" IN ('game','test','body','wellness','load'));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_origin_chk" CHECK ("origin" IN ('event','computed','recorded','adapter'));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_scope_chk" CHECK ("scope" IN ('player','goalie','team'));
--> statement-breakpoint
ALTER TABLE "metric_definitions" ADD CONSTRAINT "metric_definitions_positions_chk" CHECK ("positions" <@ ARRAY['goalie','defense','forward']::text[]);
--> statement-breakpoint
ALTER TABLE "measurements" ADD CONSTRAINT "measurements_source_chk" CHECK ("source" IN ('manual','adapter','device'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_type_chk" CHECK ("type" IN ('goal','shot','faceoff','penalty','block','goalie_change','tally'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_tally_chk" CHECK (("type" = 'tally') = ("tally_key" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_side_chk" CHECK ("side" IN ('for','against'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_period_chk" CHECK ("period" BETWEEN 1 AND 10 AND ("clock_sec" IS NULL OR "clock_sec" BETWEEN 0 AND 1800) AND "seq" >= 0);
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_strength_chk" CHECK ("strength" IS NULL OR "strength" IN ('even','pp','sh'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_shot_kind_chk" CHECK ("shot_kind" IN ('regular','penalty_shot','shootout'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_shot_result_chk" CHECK ("shot_result" IS NULL OR "shot_result" IN ('goal','saved','missed','blocked'));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_penalty_chk" CHECK (("type" = 'penalty') = ("penalty_kind" IS NOT NULL) AND ("penalty_minutes" IS NULL OR "penalty_minutes" IN (2,4,5,10,20,25)) AND ("penalty_kind" IS NULL OR "penalty_kind" IN ('minor','double_minor','major','misconduct','game_misconduct','match')));
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_opponent_number_chk" CHECK ("opponent_number" IS NULL OR "opponent_number" BETWEEN 0 AND 99);
--> statement-breakpoint
ALTER TABLE "game_events" ADD CONSTRAINT "game_events_source_chk" CHECK ("source" IN ('live','report','import'));
--> statement-breakpoint
ALTER TABLE "game_event_players" ADD CONSTRAINT "game_event_players_role_chk" CHECK ("role" IN ('scorer','assist1','assist2','shooter','faceoff_win','faceoff_loss','penalized','blocker','goalie_in','goalie_out','on_ice','goalie_on_ice','actor'));
