-- Saisonnamen je Verein eindeutig (#7). Schon vorhandene doppelte Namen bekommen vorher einen Zusatz „(2)“, „(3)“ …
-- (die älteste Saison behält ihren Namen), damit die Migration auf bestehenden Instanzen nicht abbricht.
-- Gibt es den Namen mit Zusatz schon (z. B. „X“, „X“ und „X (2)“), nimmt die Schleife die nächste freie Zahl (QA 16.12., ISSUE-003).
DO $$
DECLARE r record; n int;
BEGIN
  FOR r IN SELECT d."id", d."club_id", trim(d."name") AS base FROM (
      SELECT "id", "club_id", "name", "start_date", row_number() OVER (PARTITION BY "club_id", lower(trim("name")) ORDER BY "start_date", "id") AS rn FROM "seasons"
    ) d WHERE d.rn > 1 ORDER BY d."club_id", d."start_date", d."id"
  LOOP
    n := 2;
    WHILE EXISTS (SELECT 1 FROM "seasons" WHERE "club_id" = r."club_id" AND lower(trim("name")) = lower(r.base || ' (' || n || ')')) LOOP
      n := n + 1;
    END LOOP;
    UPDATE "seasons" SET "name" = r.base || ' (' || n || ')' WHERE "id" = r."id";
  END LOOP;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "seasons_club_name_uq" ON "seasons" USING btree ("club_id",lower(trim("name")));
