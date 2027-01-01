-- M27 Mitglieder und Adressen, Teil D (docs/Mitglieder-Plan.md): Aufnahmeantrag. Neue Tabellen und leere Spalten.
-- `notifications.user_id` darf leer sein, wenn `confirmation_id` gesetzt ist (Mail an eine Person ohne Konto); vorhandene Zeilen erfüllen die neue Regel.
CREATE TABLE "application_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"self" boolean NOT NULL,
	"guardian" boolean NOT NULL,
	"token_hash" text,
	"confirmed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "application_texts" (
	"club_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"statutes" text NOT NULL,
	"privacy" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_texts_club_id_version_pk" PRIMARY KEY("club_id","version")
);
--> statement-breakpoint
CREATE TABLE "entry_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	"text_version" integer NOT NULL,
	"confirmations" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"status" text DEFAULT 'unconfirmed' NOT NULL,
	"text_version" integer NOT NULL,
	"locale" text NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"reminded_at" timestamp with time zone,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	CONSTRAINT "member_applications_status_ck" CHECK ("member_applications"."status" IN ('unconfirmed', 'open', 'accepted', 'declined') AND ("member_applications"."status" IN ('accepted', 'declined')) = ("member_applications"."decided_at" IS NOT NULL)
    AND ("member_applications"."status" = 'accepted') = ("member_applications"."data" IS NULL) AND ("member_applications"."status" = 'unconfirmed') = ("member_applications"."completed_at" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "member_applications_id_club_uq" ON "member_applications" USING btree ("id","club_id");--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "application_slug" text;--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "application_published" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "member_settings" ADD COLUMN "application_limit_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "membership_types" ADD COLUMN "in_application" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "confirmation_id" uuid;--> statement-breakpoint
ALTER TABLE "application_confirmations" ADD CONSTRAINT "application_confirmations_application_club_fk" FOREIGN KEY ("application_id","club_id") REFERENCES "public"."member_applications"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_texts" ADD CONSTRAINT "application_texts_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_applications" ADD CONSTRAINT "entry_applications_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_applications" ADD CONSTRAINT "entry_applications_text_fk" FOREIGN KEY ("club_id","text_version") REFERENCES "public"."application_texts"("club_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_applications" ADD CONSTRAINT "member_applications_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_applications" ADD CONSTRAINT "member_applications_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_applications" ADD CONSTRAINT "member_applications_text_fk" FOREIGN KEY ("club_id","text_version") REFERENCES "public"."application_texts"("club_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "application_confirmations_position_uq" ON "application_confirmations" USING btree ("application_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "application_confirmations_token_uq" ON "application_confirmations" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "entry_applications_entry_idx" ON "entry_applications" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "member_applications_club_idx" ON "member_applications" USING btree ("club_id","status");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_confirmation_id_application_confirmations_id_fk" FOREIGN KEY ("confirmation_id") REFERENCES "public"."application_confirmations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "member_settings_slug_uq" ON "member_settings" USING btree ("application_slug");--> statement-breakpoint
CREATE INDEX "notifications_confirmation_idx" ON "notifications" USING btree ("confirmation_id") WHERE "notifications"."confirmation_id" is not null;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_ck" CHECK (("notifications"."user_id" IS NULL) <> ("notifications"."confirmation_id" IS NULL) AND ("notifications"."confirmation_id" IS NULL OR "notifications"."channel" = 'email'));