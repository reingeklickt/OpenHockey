-- Löschliste für scripts/restore.sh: alle Löschungen und Widerrufe der laufenden Datenbank, nur IDs und Zeitpunkte.
-- Bewusst reines SQL (nicht der Code der API): Beim Zurückgehen nach einem Update kann der Code älter sein als die Datenbank.
-- Eine Zeile je Eintrag, zuerst `begin`, zuletzt `end` (daran erkennt apps/api/src/erasures-apply.ts eine abgeschnittene Liste).
begin transaction isolation level repeatable read read only;
select '{"type":"begin"}';
select jsonb_build_object('type', 'audit', 'id', id, 'clubId', club_id, 'actorId', actor_id, 'at', at, 'action', action,
  'subject', jsonb_strip_nulls(jsonb_build_object('playerId', subject->'playerId', 'players', subject->'players', 'userId', subject->'userId',
    'recordId', subject->'recordId', 'op', subject->'op')))
from audit_log
where not subject ? 'redacted' and (
  (action = 'privacy:erase' and subject->>'op' is distinct from 'decline')
  or action in ('account:delete', 'account:deactivate')
  or (action = 'health:record' and subject->>'op' = 'delete'))
order by at;
select jsonb_build_object('type', 'consent', 'id', id, 'playerId', player_id, 'purpose', purpose, 'revokedAt', revoked_at)
from consents where revoked_at is not null order by revoked_at;
select '{"type":"end"}';
commit;
