-- Saisonnamen je Verein eindeutig (#7). Schon vorhandene doppelte Namen bekommen vorher einen Zusatz „(2)“, „(3)“ …
-- (die älteste Saison behält ihren Namen), damit die Migration auf bestehenden Instanzen nicht abbricht.
UPDATE "seasons" s SET "name" = trim(s."name") || ' (' || d.rn || ')'
  FROM (SELECT "id", row_number() OVER (PARTITION BY "club_id", lower(trim("name")) ORDER BY "start_date", "id") AS rn FROM "seasons") d
  WHERE d."id" = s."id" AND d.rn > 1;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seasons_club_name_uq" ON "seasons" USING btree ("club_id",lower(trim("name")));
