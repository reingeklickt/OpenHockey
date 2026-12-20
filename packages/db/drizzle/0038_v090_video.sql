CREATE TABLE IF NOT EXISTS "video_buttons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"key" text,
	"label" text NOT NULL,
	"color" text NOT NULL,
	"lead_ms" integer DEFAULT 5000 NOT NULL,
	"lag_ms" integer DEFAULT 5000 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_clips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"title" text NOT NULL,
	"start_ms" integer NOT NULL,
	"end_ms" integer NOT NULL,
	"marker_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "video_clips_range_chk" CHECK ("video_clips"."end_ms" > "video_clips"."start_ms")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clip_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"author_user_id" uuid,
	"at_ms" integer,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_marker_players" (
	"marker_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	CONSTRAINT "video_marker_players_marker_id_player_id_pk" PRIMARY KEY("marker_id","player_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_markers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"video_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"button_id" uuid NOT NULL,
	"at_ms" integer NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"game_event_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_playlist_items" (
	"playlist_id" uuid NOT NULL,
	"clip_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "video_playlist_items_playlist_id_clip_id_pk" PRIMARY KEY("playlist_id","clip_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_playlists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "video_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"object_type" text NOT NULL,
	"object_id" uuid NOT NULL,
	"video_id" uuid,
	"playlist_id" uuid,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"shared_by" uuid,
	"shared_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "video_shares_object_chk" CHECK ("video_shares"."object_type" in ('video', 'clip', 'playlist')),
	CONSTRAINT "video_shares_target_chk" CHECK ("video_shares"."target_type" in ('team', 'group', 'player'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "videos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"game_id" uuid,
	"title" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"bytes" bigint NOT NULL,
	"duration_ms" integer,
	"storage_key" text NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"delete_after" date NOT NULL,
	CONSTRAINT "videos_status_chk" CHECK ("videos"."status" in ('uploading', 'queued', 'processing', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "video_quota_gb" integer DEFAULT 50 NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "video_retention_months" integer DEFAULT 12 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_buttons_id_club_uq" ON "video_buttons" USING btree ("id","club_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_buttons_key_uq" ON "video_buttons" USING btree ("club_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_clips_id_club_uq" ON "video_clips" USING btree ("id","club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_clips_video_idx" ON "video_clips" USING btree ("video_id","start_ms");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_comments_clip_idx" ON "video_comments" USING btree ("clip_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_marker_players_player_idx" ON "video_marker_players" USING btree ("player_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_markers_id_club_uq" ON "video_markers" USING btree ("id","club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_markers_video_idx" ON "video_markers" USING btree ("video_id","at_ms");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_markers_event_uq" ON "video_markers" USING btree ("video_id","game_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "video_playlists_id_club_uq" ON "video_playlists" USING btree ("id","club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_playlists_team_idx" ON "video_playlists" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_shares_object_idx" ON "video_shares" USING btree ("object_type","object_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_shares_target_idx" ON "video_shares" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "videos_id_club_uq" ON "videos" USING btree ("id","club_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "videos_team_idx" ON "videos" USING btree ("team_id","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "videos_status_idx" ON "videos" USING btree ("status");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_buttons" ADD CONSTRAINT "video_buttons_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_clips" ADD CONSTRAINT "video_clips_video_club_fk" FOREIGN KEY ("video_id","club_id") REFERENCES "public"."videos"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_comments" ADD CONSTRAINT "video_comments_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_comments" ADD CONSTRAINT "video_comments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_comments" ADD CONSTRAINT "video_comments_clip_club_fk" FOREIGN KEY ("clip_id","club_id") REFERENCES "public"."video_clips"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_marker_players" ADD CONSTRAINT "video_marker_players_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_marker_players" ADD CONSTRAINT "video_marker_players_marker_club_fk" FOREIGN KEY ("marker_id","club_id") REFERENCES "public"."video_markers"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_marker_players" ADD CONSTRAINT "video_marker_players_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_markers" ADD CONSTRAINT "video_markers_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_markers" ADD CONSTRAINT "video_markers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_markers" ADD CONSTRAINT "video_markers_video_club_fk" FOREIGN KEY ("video_id","club_id") REFERENCES "public"."videos"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_markers" ADD CONSTRAINT "video_markers_button_club_fk" FOREIGN KEY ("button_id","club_id") REFERENCES "public"."video_buttons"("id","club_id") ON DELETE no action ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlist_items" ADD CONSTRAINT "video_playlist_items_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlist_items" ADD CONSTRAINT "video_playlist_items_playlist_club_fk" FOREIGN KEY ("playlist_id","club_id") REFERENCES "public"."video_playlists"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlist_items" ADD CONSTRAINT "video_playlist_items_clip_club_fk" FOREIGN KEY ("clip_id","club_id") REFERENCES "public"."video_clips"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlists" ADD CONSTRAINT "video_playlists_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlists" ADD CONSTRAINT "video_playlists_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_playlists" ADD CONSTRAINT "video_playlists_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_shares" ADD CONSTRAINT "video_shares_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_shares" ADD CONSTRAINT "video_shares_shared_by_users_id_fk" FOREIGN KEY ("shared_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_shares" ADD CONSTRAINT "video_shares_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_shares" ADD CONSTRAINT "video_shares_video_club_fk" FOREIGN KEY ("video_id","club_id") REFERENCES "public"."videos"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_shares" ADD CONSTRAINT "video_shares_playlist_club_fk" FOREIGN KEY ("playlist_id","club_id") REFERENCES "public"."video_playlists"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "videos" ADD CONSTRAINT "videos_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "videos" ADD CONSTRAINT "videos_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "videos" ADD CONSTRAINT "videos_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "videos" ADD CONSTRAINT "videos_team_club_fk" FOREIGN KEY ("team_id","club_id") REFERENCES "public"."teams"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
