# Plan: Verwaltungsoberfläche für den Verein

Stand 1. Januar 2027. Wunsch von Nico: ein Administrationsinterface für den Verein, und das Werkzeug soll komplett modular sein, alles läuft über einzelne Module, gegebenenfalls mit Untermodulen.

## Ausgangslage

| Befund | Beleg |
|---|---|
| Was ein Admin braucht, liegt auf neun Seiten, erreichbar über die Sammelseite „Verein“. Einen Überblick, was zu tun ist, gibt es nicht. | `apps/web/lib/shell/nav.ts` (`CLUB_TILES`) |
| „Einstellungen“ ist eine Seite mit bis zu 15 Abschnitten. Modulschalter und die Einstellungen eines Moduls stehen weit auseinander. | `apps/web/app/einstellungen/page.tsx` |
| Es gibt einen Modulkatalog mit Schaltern je Verein, aber keine Untermodule, nur eine Liste `requires`. Jedes abhängige Modul nennt darin genau eins. | `packages/shared/src/modules.ts` |
| Jede Änderung in der Verwaltung wird protokolliert, niemand kann das Protokoll lesen. | Tabelle `audit_log`, kein Endpunkt |
| Zu einer Person gibt es keine eigene Seite, nur eine Zeile in der Liste. | `apps/web/app/admin/PersonList.tsx` |

## Umfang

1. **Eine Liste für die Verwaltung** (`apps/web/lib/shell/admin-nav.ts`). Daraus entstehen Seitenleiste, Übersicht, die Sammelseite „Verein“ und die Suche. Einträge eines Moduls erscheinen nur, wenn es eingeschaltet ist.
2. **Verwaltungsmodus:** Auf Seiten der Verwaltung zeigt die Seitenleiste eines Admins deren Abschnitte (Personen, Teams und Saison, Module, Verein, System), oben der Weg zurück. Am Handy ist `/verwaltung` die Übersicht mit allen Zeilen, jede Seite führt dorthin zurück.
3. **Übersicht `/verwaltung`:** zuerst „Zu erledigen“, dann Zahlen, dann alle Bereiche, dann letzte Änderungen.
4. **Module:** `/verwaltung/module` zeigt jedes Modul mit Schalter, Untermodule eingerückt darunter. `/verwaltung/module/<id>` ist die Seite eines Moduls: Schalter, Untermodule, seine Einstellungen, seine Seiten. Ein Modul trägt seinen Platz in der Verwaltung selbst ein (`Record<ModuleId, …>`): Ein neues Modul ohne Eintrag lässt sich nicht übersetzen.
5. **Untermodule im Katalog:** `parent` ersetzt `requires`. Körper- und Vitalwerte gehören zu Leistungstests, Wellness und Belastung zu Fragebögen, Video und Anschlüsse zu Spiele und Statistik. Dazu `area` (Verein und Personen, Teamalltag, Sport, Leistung und Gesundheit, Ausstattung) für die Ordnung in der Liste. Neue Module brauchen nur ihre Zeile im Katalog und ihren Eintrag in der Verwaltung.
6. **Einstellungen aufgeteilt:** Was zu einem Modul gehört, steht auf dessen Seite. Übrig bleiben Vereinsauftritt, Regeln, Datenschutz, Erweiterungen und Testverein. `/einstellungen` leitet weiter, auch mit dem Anker aus alten Mails.
7. **Person:** `/admin/<id>` mit Konto, Rollen, Teams, Kindern, Gruppen und letzten Änderungen.
8. **Rollen und Rechte:** `/verwaltung/rollen` mit Zahl der Personen je Rolle und „Wer darf was“.
9. **Protokoll:** `/verwaltung/protokoll`, seitenweise, nach Bereich gefiltert, als CSV-Datei für eine Prüfung. Auch der Abruf der Datei steht im Protokoll.
10. **Datenschutz und Sicherheit:** `/verwaltung/datenschutz` zeigt den Stand (Zwei-Faktor-Schutz der Admins, Module mit sensiblen Daten, Einwilligungstext, Frist für Ehemalige, Aufbewahrung des Protokolls), darunter die Einstellungen dazu. Die Seite sagt, was eingestellt ist, nicht, dass der Verein damit rechtskonform ist.

Nicht im Umfang: Verwaltung über mehrere Vereine eines Servers, eigene Rollen je Verein (D1 vom 14.12. bleibt), Aufteilen des Kerns (Dienste, Fahrten und Teamwechsel als eigene, abschaltbare Module). Das letzte ist der nächste Schritt zum Ziel „alles über Module“ und braucht einen eigenen PR, weil Termine, Erinnerungen, Löschlauf und Auskunft daran hängen.

## Architektur

```
MODULES (shared, parent) ──► /club/modules ──► Modulliste, Modulseite
                       └──► /me.modules ────► ADMIN_ENTRIES.show(me)
ADMIN_ENTRIES ──► Seitenleiste (Modus) · /verwaltung · /vereinsbereich · Suche
audit_log ──► ADMIN_AUDIT (Erlaubnisliste) ──► GET /admin/audit ──► Protokoll, Person, Übersicht
```

Zweite geprüfte Form: eine eigene App „Verwaltung“ unter eigener Adresse mit eigenem Rahmen. Verworfen, weil Anmeldung, Vereinsfarbe, Suche und Handy-Leiste doppelt wären und alle vorhandenen Adressen brechen.

## Datenschutz und Sicherheit

- Alle neuen Endpunkte prüfen `user:invite` im eigenen Verein, wie die bestehenden unter `/admin`.
- Das Protokoll zeigt nur Verwaltungsvorgänge aus einer Erlaubnisliste. Zusagen, Anwesenheit, Einwilligungen, Gesundheit, Wellness, Belastung, Einschätzungen und Datenauskünfte von Familien erscheinen nicht. Neue Aktionen sind unsichtbar, bis sie jemand einträgt.
- Die Antwort enthält Art des Vorgangs und aufgelöste Namen, nie den gespeicherten Inhalt. Anonymisierte Spieler bleiben namenlos.
- Nico, 1. Januar 2027: deutsches Recht und DSGVO, Stand der Technik bei Sicherheit und Verschlüsselung, auditfähig, möglichst über Module gesteuert. Dieser PR liefert dafür Protokoll, CSV-Datei und Datenschutz-Stand. Es folgen in eigenen PRs: nachträgliche Änderungen am Protokoll erkennbar machen (verkettete Prüfsummen), Zwei-Faktor-Pflicht für Admins unabhängig von sensiblen Modulen, Nachweise (Verarbeitungsverzeichnis, technische Maßnahmen, Datenschutz-Folgenabschätzung) je eingeschaltetem Modul. Eine rechtliche Prüfung vor dem ersten echten Verein ersetzt das nicht (#33, #49).
- Keine neuen Daten, keine Migration, keine neue Abhängigkeit. Löschfrist bleibt 365 Tage.

## Prüfung (/plan-eng-review)

| Nr. | Fund | Entscheidung |
|---|---|---|
| A1 | Elternmodul ausschalten könnte Untermodule still mit ausschalten. Beim Video hängt an `changed_at` die Löschfrist der Pause. | Bleibt wie heute: erst die Untermodule ausschalten, die Meldung nennt sie. |
| A2 | Zwei Listen (Sammelseite „Verein“ und Verwaltung) würden auseinanderlaufen. | Eine Liste, die Sammelseite filtert sie. |
| C1 | Die Abfrage offener Löschanträge bräuchte es zweimal. | Gemeinsame Funktion. |
| P1 | Zeiger beim Blättern: JavaScript rundet Mikrosekunden weg, Zeilen gingen verloren. | Zeiger in ganzen Mikrosekunden. |
| T1 | Ein Modul ohne Platz in der Verwaltung fiele nicht auf. | Typ erzwingt den Eintrag, dazu ein Test für Untermodule. |

Tests: API (Rechte, Mandantentrennung, Erlaubnisliste, Blättern, Übersicht, Person), Navigation (Admin, Kaderverantwortliche, ausgeschaltete Module), E2E (Übersicht, Modul mit Untermodul, Person, Protokoll, alte Adresse, Handy).
