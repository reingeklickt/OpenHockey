CREATE TABLE "member_figures" (
	"club_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"dimension" text NOT NULL,
	"key" text NOT NULL,
	"label" text,
	"count" integer,
	"first_recorded_at" timestamp with time zone NOT NULL,
	CONSTRAINT "member_figures_club_id_year_dimension_key_pk" PRIMARY KEY("club_id","year","dimension","key"),
	CONSTRAINT "member_figures_count_ck" CHECK ("member_figures"."count" = 0 OR "member_figures"."count" >= 3)
);
--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "association_number" text;--> statement-breakpoint
ALTER TABLE "member_figures" ADD CONSTRAINT "member_figures_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;