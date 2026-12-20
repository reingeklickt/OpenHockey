ALTER TABLE "club_settings" ADD COLUMN "wellness_minors" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- v0.9.0 Teil E: Präfixe wellness_ und load_ sind jetzt für Vorlagen reserviert. Eigene Werte mit diesen Schlüsseln bekommen
-- das Präfix eigen_, damit das Einspielen der Vorlage sie nicht für Vorlagenwerte hält (Name, Daten und Verwendung bleiben).
UPDATE "metric_definitions" SET "key" = 'eigen_' || left("key", 34)
  WHERE "template_key" IS NULL AND "key" ~ '^(wellness|load)_';
