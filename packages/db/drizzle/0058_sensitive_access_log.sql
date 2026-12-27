CREATE TABLE "sensitive_access_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"purpose" text NOT NULL,
	"view" text NOT NULL,
	"day" date NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "sensitive_access_log_purpose_chk" CHECK ("sensitive_access_log"."purpose" in ('wellness', 'load', 'fitness:csv')),
	CONSTRAINT "sensitive_access_log_view_chk" CHECK ("sensitive_access_log"."view" in ('team', 'player', 'survey', 'export'))
);
--> statement-breakpoint
ALTER TABLE "sensitive_access_log" ADD CONSTRAINT "sensitive_access_log_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensitive_access_log" ADD CONSTRAINT "sensitive_access_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sensitive_access_log" ADD CONSTRAINT "sensitive_access_log_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sensitive_access_log_uq" ON "sensitive_access_log" USING btree ("actor_user_id","player_id","purpose","view","day");--> statement-breakpoint
CREATE INDEX "sensitive_access_log_player_idx" ON "sensitive_access_log" USING btree ("player_id","at");