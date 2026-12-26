CREATE TABLE IF NOT EXISTS "fitness_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid,
	"adapter" text NOT NULL,
	"remote_user_id" text NOT NULL,
	"access_token_enc" text NOT NULL,
	"connected_by" uuid,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sync_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"ended_at" timestamp with time zone,
	CONSTRAINT "fitness_connections_error_chk" CHECK ("fitness_connections"."last_error" in ('reauth', 'unavailable')),
	CONSTRAINT "fitness_connections_ended_chk" CHECK (("fitness_connections"."player_id" is null) = ("fitness_connections"."ended_at" is not null))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fitness_oauth_states" (
	"state_hash" text PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"adapter" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fitness_providers" (
	"club_id" uuid NOT NULL,
	"adapter" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret_enc" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "fitness_providers_club_id_adapter_pk" PRIMARY KEY("club_id","adapter")
);
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_connections" ADD CONSTRAINT "fitness_connections_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_connections" ADD CONSTRAINT "fitness_connections_connected_by_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_connections" ADD CONSTRAINT "fitness_connections_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_oauth_states" ADD CONSTRAINT "fitness_oauth_states_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_oauth_states" ADD CONSTRAINT "fitness_oauth_states_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_oauth_states" ADD CONSTRAINT "fitness_oauth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_providers" ADD CONSTRAINT "fitness_providers_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "fitness_providers" ADD CONSTRAINT "fitness_providers_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fitness_connections_player_uq" ON "fitness_connections" USING btree ("player_id","adapter");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fitness_connections_remote_uq" ON "fitness_connections" USING btree ("club_id","adapter","remote_user_id") WHERE "fitness_connections"."ended_at" is null;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fitness_connections_due_idx" ON "fitness_connections" USING btree ("next_sync_at");