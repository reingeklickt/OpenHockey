CREATE TABLE "test_attempt_clears" (
	"club_id" uuid NOT NULL,
	"test_day_id" uuid NOT NULL,
	"player_id" uuid NOT NULL,
	"metric_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"revision" integer NOT NULL,
	CONSTRAINT "test_attempt_clears_test_day_id_player_id_metric_id_attempt_pk" PRIMARY KEY("test_day_id","player_id","metric_id","attempt")
);
--> statement-breakpoint
ALTER TABLE "test_attempt_clears" ADD CONSTRAINT "test_attempt_clears_day_club_fk" FOREIGN KEY ("test_day_id","club_id") REFERENCES "public"."test_days"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_attempt_clears" ADD CONSTRAINT "test_attempt_clears_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_attempt_clears" ADD CONSTRAINT "test_attempt_clears_metric_club_fk" FOREIGN KEY ("metric_id","club_id") REFERENCES "public"."metric_definitions"("id","club_id") ON DELETE cascade ON UPDATE no action;