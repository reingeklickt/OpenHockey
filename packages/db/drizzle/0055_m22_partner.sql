-- M22 Partner des Vereins (docs/M22-Plan.md). Nur neue Tabellen und leere Spalten, vorhandene Daten bleiben unverändert.
CREATE TABLE IF NOT EXISTS "partner_agreements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"content" text,
	"filed_at" text,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_agreements_range_ck" CHECK ("partner_agreements"."valid_to" >= "partner_agreements"."valid_from"),
	CONSTRAINT "partner_agreements_status_ck" CHECK ("partner_agreements"."status" IN ('draft', 'active', 'ended'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partner_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"partner_id" uuid NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"role" text,
	"phone" text,
	"email" text,
	"note" text,
	"user_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL,
	"ends_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"description" text,
	"website" text,
	"address" text,
	"starts_on" date,
	"ends_on" date,
	"visibility" text DEFAULT 'managers' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_range_ck" CHECK ("partners"."ends_on" >= "partners"."starts_on"),
	CONSTRAINT "partners_visibility_ck" CHECK ("partners"."visibility" IN ('managers', 'club'))
);
--> statement-breakpoint
-- Vor den Fremdschlüsseln: Ziel für (partner_id, club_id), damit nichts auf einen Partner eines anderen Vereins zeigt.
CREATE UNIQUE INDEX IF NOT EXISTS "partners_id_club_uq" ON "partners" USING btree ("id","club_id");--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "partner_id" uuid;--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "partner_id" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "partner_agreements" ADD CONSTRAINT "partner_agreements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "partner_agreements" ADD CONSTRAINT "partner_agreements_partner_club_fk" FOREIGN KEY ("partner_id","club_id") REFERENCES "public"."partners"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "partner_contacts" ADD CONSTRAINT "partner_contacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "partner_contacts" ADD CONSTRAINT "partner_contacts_partner_club_fk" FOREIGN KEY ("partner_id","club_id") REFERENCES "public"."partners"("id","club_id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "partners" ADD CONSTRAINT "partners_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_agreements_partner_idx" ON "partner_agreements" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_contacts_partner_idx" ON "partner_contacts" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partner_contacts_user_idx" ON "partner_contacts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "partners_club_name_uq" ON "partners" USING btree ("club_id",lower("name"));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "partners_club_kind_idx" ON "partners" USING btree ("club_id","kind");--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "groups" ADD CONSTRAINT "groups_partner_club_fk" FOREIGN KEY ("partner_id","club_id") REFERENCES "public"."partners"("id","club_id") ON DELETE SET NULL ("partner_id") ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "venues" ADD CONSTRAINT "venues_partner_club_fk" FOREIGN KEY ("partner_id","club_id") REFERENCES "public"."partners"("id","club_id") ON DELETE SET NULL ("partner_id") ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "groups_partner_idx" ON "groups" USING btree ("partner_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "venues_partner_idx" ON "venues" USING btree ("partner_id");