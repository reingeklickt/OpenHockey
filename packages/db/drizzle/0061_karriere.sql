CREATE TABLE "career_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text,
	"club_name" text,
	"team" text,
	"season" text,
	"entered_by" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "career_entries_kind_ck" CHECK (("career_entries"."kind" = 'station' AND "career_entries"."club_name" IS NOT NULL AND "career_entries"."title" IS NULL) OR ("career_entries"."kind" = 'honour' AND "career_entries"."title" IS NOT NULL)),
	CONSTRAINT "career_entries_by_ck" CHECK ("career_entries"."entered_by" IN ('family', 'club'))
);
--> statement-breakpoint
ALTER TABLE "career_entries" ADD CONSTRAINT "career_entries_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "career_entries" ADD CONSTRAINT "career_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "career_entries_player_idx" ON "career_entries" USING btree ("player_id");