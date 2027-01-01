-- Nummernliste für scripts/restore.sh (M29): vergebene Nummern, Datum und Betrag der Rechnungen der laufenden Datenbank, keine Namen und keine IBAN.
-- Ohne sie vergäbe eine zurückgespielte Sicherung die Nummern von Rechnungen noch einmal, die beim Empfänger längst angekommen sind.
-- Bewusst reines SQL wie erasures-export.sql. Eine ältere Datenbank ohne Finanzen ergibt eine leere, vollständige Liste (`begin` und `end`).
begin transaction isolation level repeatable read read only;
select '{"type":"begin"}';
select to_regclass('public.finance_settings') is not null as finance \gset
\if :finance
select jsonb_build_object('type', 'club', 'id', f.club_id, 'payments', (select count(*) from payments p where p.club_id = f.club_id)) from finance_settings f;
select jsonb_build_object('type', 'series', 'clubId', club_id, 'kind', kind, 'year', year, 'last', last) from number_series;
select jsonb_build_object('type', 'invoice', 'clubId', i.club_id, 'year', i.year, 'seq', i.seq, 'issuedOn', i.issued_on, 'gross', i.gross, 'cancels', o.number)
  from invoices i left join invoices o on o.id = i.cancels_id where i.status = 'issued';
-- Eine noch offene Prüfung aus einer früheren Wiederherstellung geht sonst mit dieser Datenbank verloren.
select jsonb_build_object('type', 'hold', 'clubId', club_id, 'known', coalesce((hold->>'known')::boolean, false), 'missing', coalesce(hold->'missing', '[]'::jsonb)) from finance_settings where hold_since is not null;
\endif
select '{"type":"end"}';
commit;
