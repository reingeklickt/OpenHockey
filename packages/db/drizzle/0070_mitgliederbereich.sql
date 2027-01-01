-- M27 Mitglieder und Adressen, Teil C (docs/Mitglieder-Plan.md): Mitgliederbereich. Neue Tabellen, eine leere Spalte und der Zugang über eine Mitgliedschaft.
-- Solange das Modul „member_area“ aus ist (Standard), liefert `club_people` dieselben Zeilen wie vorher.
CREATE TABLE "consent_purposes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"text" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "entry_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"purpose_id" uuid NOT NULL,
	"text_version" integer NOT NULL,
	"text" text NOT NULL,
	"by_self" boolean NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "member_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"wanted" jsonb NOT NULL,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"effective_on" date,
	"note" text,
	CONSTRAINT "member_requests_kind_ck" CHECK ("member_requests"."kind" IN ('name', 'birth_date', 'type', 'area', 'exit')),
	CONSTRAINT "member_requests_status_ck" CHECK ("member_requests"."status" IN ('open', 'accepted', 'declined') AND ("member_requests"."status" = 'open') = ("member_requests"."decided_at" IS NULL) AND NOT ("member_requests"."kind" = 'exit' AND "member_requests"."status" = 'declined'))
);
--> statement-breakpoint
ALTER TABLE "address_entries" ADD COLUMN "self_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "consent_purposes" ADD CONSTRAINT "consent_purposes_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_consents" ADD CONSTRAINT "entry_consents_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_consents" ADD CONSTRAINT "entry_consents_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entry_consents" ADD CONSTRAINT "entry_consents_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "consent_purposes_id_club_uq" ON "consent_purposes" USING btree ("id","club_id");--> statement-breakpoint
ALTER TABLE "entry_consents" ADD CONSTRAINT "entry_consents_purpose_club_fk" FOREIGN KEY ("purpose_id","club_id") REFERENCES "public"."consent_purposes"("id","club_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_requests" ADD CONSTRAINT "member_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_requests" ADD CONSTRAINT "member_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_requests" ADD CONSTRAINT "member_requests_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "consent_purposes_club_name_uq" ON "consent_purposes" USING btree ("club_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "entry_consents_running_uq" ON "entry_consents" USING btree ("entry_id","purpose_id","by_self") WHERE "entry_consents"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "entry_consents_purpose_idx" ON "entry_consents" USING btree ("purpose_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_requests_open_uq" ON "member_requests" USING btree ("entry_id","kind",coalesce("wanted" ->> 'areaId', '')) WHERE "member_requests"."status" = 'open';--> statement-breakpoint
CREATE INDEX "member_requests_club_idx" ON "member_requests" USING btree ("club_id","status");--> statement-breakpoint
CREATE INDEX "address_entries_self_changed_idx" ON "address_entries" USING btree ("club_id") WHERE "address_entries"."self_changed_at" is not null;--> statement-breakpoint
-- Von Hand: Konto am eigenen Eintrag oder an dem einer sorgeberechtigten Person eines Mitglieds unter 18. Tage zählen in der Zeitzone des Vereins,
-- gleiche Altersregel wie `isMinor` (packages/db/src/address-book.ts). Ohne Modulschalter; den prüft, wer den View nutzt.
CREATE VIEW "member_relations" AS
  SELECT e."user_id", e."club_id", e."id" AS "entry_id" FROM "address_entries" e JOIN "clubs" c ON c."id" = e."club_id"
    WHERE e."user_id" IS NOT NULL AND EXISTS (SELECT 1 FROM "club_memberships" m WHERE m."entry_id" = e."id"
      AND m."valid_from" <= (now() AT TIME ZONE c."timezone")::date AND (m."valid_to" IS NULL OR m."valid_to" >= (now() AT TIME ZONE c."timezone")::date))
  UNION SELECT g."user_id", g."club_id", x."child_entry_id" FROM "address_entries" g JOIN "clubs" c ON c."id" = g."club_id"
    JOIN "entry_guardians" x ON x."guardian_entry_id" = g."id" JOIN "address_entry_people" k ON k."id" = x."child_entry_id"
    WHERE g."user_id" IS NOT NULL AND date_part('year', age((now() AT TIME ZONE c."timezone")::date, k."birth_date")) < 18
      AND EXISTS (SELECT 1 FROM "club_memberships" m WHERE m."entry_id" = x."child_entry_id"
      AND m."valid_from" <= (now() AT TIME ZONE c."timezone")::date AND (m."valid_to" IS NULL OR m."valid_to" >= (now() AT TIME ZONE c."timezone")::date));
--> statement-breakpoint
CREATE OR REPLACE VIEW "club_people" AS
  SELECT "user_id", "club_id" FROM "club_roles"
  UNION SELECT sa."user_id", t."club_id" FROM "staff_assignments" sa JOIN "teams" t ON t."id" = sa."team_id"
    WHERE sa."valid_to" IS NULL OR sa."valid_to" > now()
  UNION SELECT l."parent_user_id", p."club_id" FROM "parent_player_links" l JOIN "players" p ON p."id" = l."player_id"
    WHERE l."valid_to" IS NULL OR l."valid_to" > now()
  UNION SELECT "user_id", "club_id" FROM "players" WHERE "user_id" IS NOT NULL
  UNION SELECT m."user_id", g."club_id" FROM "group_members" m JOIN "groups" g ON g."id" = m."group_id"
    WHERE m."valid_from" <= now() AND (m."valid_to" IS NULL OR m."valid_to" > now())
  UNION SELECT r."user_id", r."club_id" FROM "member_relations" r
    WHERE (SELECT count(*) FROM "club_modules" cm WHERE cm."club_id" = r."club_id" AND cm."module_id" IN ('members', 'member_area') AND cm."enabled") = 2;
