-- M27 Mitglieder und Adressen, Teil A (docs/Mitglieder-Plan.md). Nur neue Tabellen und eine leere Spalte, vorhandene Daten bleiben unverändert.
CREATE TABLE "address_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"birth_date" date,
	"gender" text,
	"org_name" text,
	"street" text,
	"postal_code" text,
	"city" text,
	"country" text DEFAULT 'DE' NOT NULL,
	"email" text,
	"phone" text,
	"member_number" text,
	"player_id" uuid,
	"user_id" uuid,
	"family_id" uuid,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"hide_address" boolean DEFAULT false NOT NULL,
	"inactive_since" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_self" boolean DEFAULT false NOT NULL,
	CONSTRAINT "address_entries_kind_ck" CHECK (CASE "address_entries"."kind"
      WHEN 'organization' THEN "address_entries"."org_name" IS NOT NULL AND "address_entries"."first_name" IS NULL AND "address_entries"."last_name" IS NULL AND "address_entries"."birth_date" IS NULL AND "address_entries"."gender" IS NULL AND "address_entries"."player_id" IS NULL AND "address_entries"."user_id" IS NULL
      WHEN 'person' THEN "address_entries"."org_name" IS NULL AND CASE WHEN "address_entries"."player_id" IS NULL THEN "address_entries"."first_name" IS NOT NULL AND "address_entries"."last_name" IS NOT NULL
        ELSE "address_entries"."first_name" IS NULL AND "address_entries"."last_name" IS NULL AND "address_entries"."birth_date" IS NULL END
      ELSE false END),
	CONSTRAINT "address_entries_gender_ck" CHECK ("address_entries"."gender" IN ('f', 'm', 'd'))
);
--> statement-breakpoint
CREATE TABLE "address_labels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "club_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	CONSTRAINT "club_memberships_range_ck" CHECK ("club_memberships"."valid_to" >= "club_memberships"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "entry_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"options" text[] DEFAULT '{}'::text[] NOT NULL,
	"self_visible" boolean DEFAULT false NOT NULL,
	"self_editable" boolean DEFAULT false NOT NULL,
	"delete_at_exit" boolean DEFAULT false NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "entry_fields_type_ck" CHECK ("entry_fields"."type" IN ('text', 'number', 'date', 'boolean', 'choice'))
);
--> statement-breakpoint
CREATE TABLE "entry_guardians" (
	"club_id" uuid NOT NULL,
	"child_entry_id" uuid NOT NULL,
	"guardian_entry_id" uuid NOT NULL,
	CONSTRAINT "entry_guardians_child_entry_id_guardian_entry_id_pk" PRIMARY KEY("child_entry_id","guardian_entry_id"),
	CONSTRAINT "entry_guardians_self_ck" CHECK ("entry_guardians"."child_entry_id" <> "entry_guardians"."guardian_entry_id")
);
--> statement-breakpoint
CREATE TABLE "entry_labels" (
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"until" date,
	CONSTRAINT "entry_labels_entry_id_label_id_pk" PRIMARY KEY("entry_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member_settings" (
	"club_id" uuid PRIMARY KEY NOT NULL,
	"next_number" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "membership_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"area_id" uuid NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	CONSTRAINT "membership_areas_range_ck" CHECK ("membership_areas"."valid_to" >= "membership_areas"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "membership_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "areas" ADD COLUMN "federation_code" text;
--> statement-breakpoint
-- Vor den Fremdschlüsseln: Ziele für (id, club_id), damit nichts auf einen anderen Verein zeigt.
CREATE UNIQUE INDEX "address_entries_id_club_uq" ON "address_entries" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "address_labels_id_club_uq" ON "address_labels" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "families_id_club_uq" ON "families" USING btree ("id","club_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_types_id_club_uq" ON "membership_types" USING btree ("id","club_id");
--> statement-breakpoint
ALTER TABLE "address_entries" ADD CONSTRAINT "address_entries_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "address_entries" ADD CONSTRAINT "address_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "address_entries" ADD CONSTRAINT "address_entries_player_club_fk" FOREIGN KEY ("player_id","club_id") REFERENCES "public"."players"("id","club_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "address_entries" ADD CONSTRAINT "address_entries_family_club_fk" FOREIGN KEY ("family_id","club_id") REFERENCES "public"."families"("id","club_id") ON DELETE SET NULL ("family_id") ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "address_labels" ADD CONSTRAINT "address_labels_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "club_memberships" ADD CONSTRAINT "club_memberships_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "club_memberships" ADD CONSTRAINT "club_memberships_type_club_fk" FOREIGN KEY ("type_id","club_id") REFERENCES "public"."membership_types"("id","club_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entry_fields" ADD CONSTRAINT "entry_fields_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entry_guardians" ADD CONSTRAINT "entry_guardians_child_club_fk" FOREIGN KEY ("child_entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entry_guardians" ADD CONSTRAINT "entry_guardians_guardian_club_fk" FOREIGN KEY ("guardian_entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entry_labels" ADD CONSTRAINT "entry_labels_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "entry_labels" ADD CONSTRAINT "entry_labels_label_club_fk" FOREIGN KEY ("label_id","club_id") REFERENCES "public"."address_labels"("id","club_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "families" ADD CONSTRAINT "families_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "member_settings" ADD CONSTRAINT "member_settings_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "membership_areas" ADD CONSTRAINT "membership_areas_entry_club_fk" FOREIGN KEY ("entry_id","club_id") REFERENCES "public"."address_entries"("id","club_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "membership_areas" ADD CONSTRAINT "membership_areas_area_club_fk" FOREIGN KEY ("area_id","club_id") REFERENCES "public"."areas"("id","club_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "membership_types" ADD CONSTRAINT "membership_types_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "address_entries_club_player_uq" ON "address_entries" USING btree ("club_id","player_id") WHERE "address_entries"."player_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "address_entries_club_user_uq" ON "address_entries" USING btree ("club_id","user_id") WHERE "address_entries"."user_id" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "address_entries_club_number_uq" ON "address_entries" USING btree ("club_id","member_number") WHERE "address_entries"."member_number" is not null;
--> statement-breakpoint
CREATE INDEX "address_entries_club_name_idx" ON "address_entries" USING btree ("club_id",lower("last_name"));
--> statement-breakpoint
CREATE INDEX "address_entries_user_idx" ON "address_entries" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "address_entries_family_idx" ON "address_entries" USING btree ("family_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "address_labels_club_name_uq" ON "address_labels" USING btree ("club_id",lower("name"));
--> statement-breakpoint
CREATE INDEX "club_memberships_entry_idx" ON "club_memberships" USING btree ("entry_id");
--> statement-breakpoint
CREATE INDEX "club_memberships_type_idx" ON "club_memberships" USING btree ("type_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "entry_fields_club_name_uq" ON "entry_fields" USING btree ("club_id",lower("name"));
--> statement-breakpoint
CREATE INDEX "entry_guardians_guardian_idx" ON "entry_guardians" USING btree ("guardian_entry_id");
--> statement-breakpoint
CREATE INDEX "entry_labels_label_idx" ON "entry_labels" USING btree ("label_id");
--> statement-breakpoint
CREATE INDEX "families_club_idx" ON "families" USING btree ("club_id");
--> statement-breakpoint
CREATE INDEX "membership_areas_entry_idx" ON "membership_areas" USING btree ("entry_id");
--> statement-breakpoint
CREATE INDEX "membership_areas_area_idx" ON "membership_areas" USING btree ("area_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "membership_types_club_name_uq" ON "membership_types" USING btree ("club_id",lower("name"));
--> statement-breakpoint
-- Zeiträume: der letzte Tag zählt mit, deshalb beide Grenzen eingeschlossen. Leeres Ende = läuft.
ALTER TABLE "club_memberships" ADD CONSTRAINT "club_memberships_no_overlap"
  EXCLUDE USING gist ("entry_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);
--> statement-breakpoint
ALTER TABLE "membership_areas" ADD CONSTRAINT "membership_areas_no_overlap"
  EXCLUDE USING gist ("entry_id" WITH =, "area_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);
--> statement-breakpoint
-- Name und Geburtsdatum kommen vom Spieler, wenn einer verknüpft ist. Alle Leser nutzen diesen View.
CREATE VIEW "address_entry_people" AS
  SELECT e.id, e.club_id, e.kind,
    COALESCE(p.first_name, e.first_name) AS first_name,
    COALESCE(p.last_name, e.last_name) AS last_name,
    COALESCE(p.birth_date, e.birth_date) AS birth_date,
    COALESCE(e.org_name, COALESCE(p.first_name, e.first_name) || ' ' || COALESCE(p.last_name, e.last_name)) AS name,
    lower(COALESCE(e.org_name, COALESCE(p.last_name, e.last_name) || ' ' || COALESCE(p.first_name, e.first_name))) AS sort_name
  FROM address_entries e
  LEFT JOIN players p ON p.id = e.player_id AND p.club_id = e.club_id;
