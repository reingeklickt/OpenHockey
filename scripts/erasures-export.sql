-- Löschliste für scripts/restore.sh: alle Löschungen und Widerrufe der laufenden Datenbank, nur IDs und Zeitpunkte.
-- Bewusst reines SQL (nicht der Code der API): Beim Zurückgehen nach einem Update kann der Code älter sein als die Datenbank.
-- Eine Zeile je Eintrag, zuerst `begin`, zuletzt `end` (daran erkennt apps/api/src/erasures-apply.ts eine abgeschnittene Liste).
begin transaction isolation level repeatable read read only;
select '{"type":"begin"}';
-- Personen am Zustand erkennen, nicht am Audit-Log: Wer zu keinem Verein mehr gehört, hinterlässt beim Löschen des Kontos dort keine Zeile.
select jsonb_build_object('type', 'player', 'id', id, 'at', anonymized_at) from players where anonymized_at is not null;
select jsonb_build_object('type', 'account', 'id', id, 'at', updated_at) from users where email = 'deleted+' || id || '@invalid';
select jsonb_build_object('type', 'consent', 'id', id, 'at', revoked_at) from consents where revoked_at is not null;
-- Nachweise, dazu einzeln gelöschte Gesundheitseinträge, Einschätzungen, Einträge und Abschnitte der Karriere, Adresseinträge (nur im Audit-Log zu erkennen)
-- und widerrufene Einwilligungen von Mitgliedern (ohne deren Tabelle zu nennen: Eine ältere Datenbank hat sie noch nicht).
select jsonb_build_object('type', 'audit', 'id', id, 'clubId', club_id, 'actorId', actor_id, 'at', at, 'action', action,
  'subject', jsonb_strip_nulls(jsonb_build_object('playerId', subject->'playerId', 'players', subject->'players', 'userId', subject->'userId',
    'recordId', subject->'recordId', 'assessmentId', subject->'assessmentId', 'entryId', subject->'entryId', 'careerSectionId', subject->'careerSectionId', 'op', subject->'op',
    'addressEntryId', subject->'addressEntryId', 'consentId', subject->'consentId')))
from audit_log
where not subject ? 'redacted' and (
  (action = 'privacy:erase' and subject->>'op' is distinct from 'decline')
  or action in ('account:delete', 'account:deactivate')
  or (action = 'health:record' and subject->>'op' = 'delete')
  or (action = 'assessment:manage' and subject->>'op' = 'assessment:delete')
  or (action = 'career:edit' and subject->>'op' in ('entry:remove', 'section:remove'))
  or (action = 'membership:self' and subject->>'op' = 'consent:revoke' and subject ? 'consentId'));
select '{"type":"end"}';
commit;
