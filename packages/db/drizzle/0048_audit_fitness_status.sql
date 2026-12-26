-- Die Spielfähigkeit (Gesundheitsdatum) stand im Audit-Log und überlebte dort den Widerruf. Neue Einträge nennen nur noch, dass sie geändert wurde.
UPDATE "audit_log" SET "subject" = "subject" - 'status' WHERE "action" = 'health:record' AND "subject"->>'op' = 'status';
