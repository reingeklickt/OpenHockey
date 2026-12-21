ALTER TABLE "club_settings" ALTER COLUMN "video_retention_months" SET DEFAULT 6;--> statement-breakpoint
-- Rechtsprüfung 21.12.: Video-Löschfrist höchstens 12 Monate (Vereinseinstellung und bestehende Videos).
UPDATE "club_settings" SET "video_retention_months" = 12 WHERE "video_retention_months" > 12;--> statement-breakpoint
UPDATE "videos" SET "delete_after" = (("created_at" AT TIME ZONE 'UTC')::date + interval '12 months')::date WHERE "delete_after" > (("created_at" AT TIME ZONE 'UTC')::date + interval '12 months')::date;--> statement-breakpoint
-- Freigaben an Gruppen ohne Bezug zum Team des Videos bzw. der Liste werden zurückgenommen (Zeile bleibt als Protokoll).
UPDATE "video_shares" AS sh SET "revoked_at" = now()
  WHERE sh."target_type" = 'group' AND sh."revoked_at" IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM "groups" g
      WHERE g."id" = sh."target_id"
        AND g."team_id" = COALESCE((SELECT v."team_id" FROM "videos" v WHERE v."id" = sh."video_id"), (SELECT p."team_id" FROM "video_playlists" p WHERE p."id" = sh."playlist_id"))
    );--> statement-breakpoint
-- Spielfähigkeit ohne laufende Einwilligung (Zweck health) ist ein Gesundheitsdatum ohne Grundlage und wird gelöscht.
DELETE FROM "player_fitness_status" WHERE "player_id" NOT IN (SELECT "player_id" FROM "consents" WHERE "purpose" = 'health' AND "revoked_at" IS NULL);
