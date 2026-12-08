CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_no_overlap"
  EXCLUDE USING gist (
    "player_id" WITH =,
    "team_id" WITH =,
    tstzrange("valid_from", COALESCE("valid_to", 'infinity'::timestamptz)) WITH &&
  );
--> statement-breakpoint
ALTER TABLE "parent_player_links" ADD CONSTRAINT "ppl_valid_range" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");
--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "tm_valid_range" CHECK ("valid_to" IS NULL OR "valid_to" > "valid_from");
