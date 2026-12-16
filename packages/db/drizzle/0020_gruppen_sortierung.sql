-- Gruppen, die vor dem Sortierwert-Fix aus M11 angelegt wurden, stehen alle auf 0 und damit vor den Vorlagen.
-- Wie bei neuen Gruppen: Vorlagen nach ihrer Katalog-Reihenfolge (GROUP_TEMPLATES), eigene Gruppen dahinter (100).
-- Erkannt wird eine Vorlage am Namen; eine umbenannte Vorlage rückt ans Ende zu den eigenen Gruppen.
UPDATE "groups" SET "sort" = CASE trim("name")
  WHEN 'Vorstand' THEN 0 WHEN 'Jugendleitung' THEN 1 WHEN 'Sportliche Leitung' THEN 2 WHEN 'Kampfgericht' THEN 3 WHEN 'Elternrat' THEN 4
  ELSE 100 END
WHERE "sort" = 0;
