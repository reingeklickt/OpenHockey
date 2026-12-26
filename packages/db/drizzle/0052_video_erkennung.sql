CREATE TABLE IF NOT EXISTS "video_analyses" (
	"video_id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"model" text,
	"labels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"step_ms" integer NOT NULL,
	"width" integer,
	"height" integer,
	"done" integer DEFAULT 0 NOT NULL,
	"frames" jsonb,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "video_analyses_status_chk" CHECK ("video_analyses"."status" in ('queued', 'processing', 'ready', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "video_analysis" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_analyses" ADD CONSTRAINT "video_analyses_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_analyses" ADD CONSTRAINT "video_analyses_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "video_analyses" ADD CONSTRAINT "video_analyses_video_club_fk" FOREIGN KEY ("video_id","club_id") REFERENCES "public"."videos"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "video_analyses_status_idx" ON "video_analyses" USING btree ("status","created_at");