CREATE TABLE IF NOT EXISTS "video_reviews" (
	"video_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	CONSTRAINT "video_reviews_video_id_player_id_pk" PRIMARY KEY("video_id","player_id")
);
--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "filmed_at" timestamp with time zone;--> statement-breakpoint
-- Von Hand: Tag der Aufnahme aus dem Spiel übernehmen, solange der Verweis noch besteht (#49).
UPDATE "videos" v SET "filmed_at" = LEAST(COALESCE(g."starts_at", e."starts_at"), v."created_at") FROM "games" g JOIN "events" e ON e."id" = g."event_id" WHERE g."id" = v."game_id";--> statement-breakpoint
ALTER TABLE "videos" ADD COLUMN "original_created_at" timestamp with time zone;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_reviews" ADD CONSTRAINT "video_reviews_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_reviews" ADD CONSTRAINT "video_reviews_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_reviews" ADD CONSTRAINT "video_reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_reviews" ADD CONSTRAINT "video_reviews_video_club_fk" FOREIGN KEY ("video_id","club_id") REFERENCES "public"."videos"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_reviews_player_idx" ON "video_reviews" USING btree ("player_id");