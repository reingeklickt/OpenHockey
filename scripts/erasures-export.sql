-- Löschliste für scripts/restore.sh: alle Löschungen und Widerrufe der laufenden Datenbank, nur IDs und Zeitpunkte.
-- Bewusst reines SQL (nicht der Code der API): Beim Zurückgehen nach einem Update kann der Code älter sein als die Datenbank.
-- Eine Zeile je Eintrag, zuerst `begin`, zuletzt `end` (daran erkennt apps/api/src/erasures-apply.ts eine abgeschnittene Liste).
begin transaction isolation level repeatable read read only;
select '{"type":"begin"}';
-- Personen am Zustand erkennen, nicht am Audit-Log: Wer zu keinem Verein mehr gehört, hinterlässt beim Löschen des Kontos dort keine Zeile.
select jsonb_build_object('type', 'player', 'id', id, 'at', anonymized_at) from players where anonymized_at is not null;
select jsonb_build_object('type', 'account', 'id', id, 'at', updated_at) from users where email = 'deleted+' || id || '@invalid';
select jsonb_build_object('type', 'consent', 'id', id, 'at', revoked_at) from consents where revoked_at is not null;
-- M27 Teil C: Einwilligungen von Mitgliedern. Aus dem Audit-Log, weil eine ältere Datenbank ihre Tabelle nicht hat; als `consent`, weil ältere Versionen nur diese Art lesen können.
select jsonb_build_object('type', 'consent', 'id', c.id, 'at', min(l.at)) from audit_log l, jsonb_array_elements_text(l.subject->'consentIds') c(id)
  where l.action = 'membership:self' and l.subject->>'op' = 'consent:revoke' group by c.id;
-- M27 Teil D: Aufnahmeanträge, die jemand gelöscht hat oder deren Person später aus dem Adressbuch gelöscht wurde. Ebenfalls als `consent` mit der Kennung des Antrags, damit ältere Versionen die Liste lesen können.
select jsonb_build_object('type', 'consent', 'id', l.subject->'applicationId', 'at', l.at) from audit_log l
  where l.action = 'member:manage' and (l.subject->>'op' = 'application:delete' or (l.subject->>'op' = 'application:accept' and exists (
    select 1 from audit_log e where e.club_id = l.club_id and e.action = 'privacy:erase' and e.subject->>'op' is distinct from 'decline' and l.subject->'addressEntryIds' ? (e.subject->>'addressEntryId'))));
-- Nachweise, dazu einzeln gelöschte Gesundheitseinträge, Einschätzungen, Einträge und Abschnitte der Karriere, Adresseinträge (nur im Audit-Log zu erkennen).
select jsonb_build_object('type', 'audit', 'id', id, 'clubId', club_id, 'actorId', actor_id, 'at', at, 'action', action,
  'subject', jsonb_strip_nulls(jsonb_build_object('playerId', subject->'playerId', 'players', subject->'players', 'userId', subject->'userId',
    'recordId', subject->'recordId', 'assessmentId', subject->'assessmentId', 'entryId', subject->'entryId', 'careerSectionId', subject->'careerSectionId', 'op', subject->'op',
    'addressEntryId', subject->'addressEntryId')))
from audit_log
where not subject ? 'redacted' and (
  (action = 'privacy:erase' and subject->>'op' is distinct from 'decline')
  or action in ('account:delete', 'account:deactivate')
  or (action = 'health:record' and subject->>'op' = 'delete')
  or (action = 'assessment:manage' and subject->>'op' = 'assessment:delete')
  or (action = 'career:edit' and subject->>'op' in ('entry:remove', 'section:remove')));
select '{"type":"end"}';
commit;
