CREATE TABLE "test_ratings" (
	"club_id" uuid NOT NULL,
	"test_day_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"target_version_id" uuid NOT NULL,
	"age_basis" text NOT NULL,
	"season_start" date,
	"age" integer NOT NULL,
	"position" text NOT NULL,
	"area_id" uuid,
	"area_name" text,
	"pick" text NOT NULL,
	"better" text NOT NULL,
	"target_value" numeric,
	"target_min" numeric,
	"target_label" text,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" uuid,
	"corrected" text[],
	"reason" text,
	CONSTRAINT "test_ratings_test_day_id_player_id_metric_id_version_pk" PRIMARY KEY("test_day_id","player_id","metric_id","version"),
	CONSTRAINT "test_ratings_version_chk" CHECK ("test_ratings"."version" >= 1 and ("test_ratings"."version" = 1) = ("test_ratings"."corrected" is null))
);
--> statement-breakpoint
CREATE TABLE "test_target_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"hash" text NOT NULL,
	"targets" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "test_days" ADD COLUMN "rating_unknown" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "test_target_versions_id_club_uq" ON "test_target_versions" USING btree ("id","club_id");
--> statement-breakpoint
ALTER TABLE "test_ratings" ADD CONSTRAINT "test_ratings_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "test_ratings" ADD CONSTRAINT "test_ratings_day_club_fk" FOREIGN KEY ("test_day_id","club_id") REFERENCES "public"."test_days"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "test_ratings" ADD CONSTRAINT "test_ratings_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "test_ratings" ADD CONSTRAINT "test_ratings_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "test_ratings" ADD CONSTRAINT "test_ratings_target_version_club_fk" FOREIGN KEY ("target_version_id","club_id") REFERENCES "public"."test_target_versions"("id","club_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "test_target_versions" ADD CONSTRAINT "test_target_versions_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "test_ratings_player_idx" ON "test_ratings" USING btree ("player_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "test_target_versions_content_uq" ON "test_target_versions" USING btree ("club_id","metric_id","hash");
--> statement-breakpoint
-- #321: Von diesen Testtagen ist der damalige Maßstab nicht bekannt. Auch wieder geöffnete (laut Protokoll schon einmal abgeschlossen), damit ein erneutes Abschließen keinen erfindet.
UPDATE "test_days" d SET "rating_unknown" = true
WHERE d."closed_at" IS NOT NULL OR d."id"::text IN (
  SELECT a."subject"->>'testDayId' FROM "audit_log" a WHERE a."action" = 'test:manage' AND a."subject"->>'op' = 'test_day_update' AND a."subject"->>'closed' = 'true'
);
