# Grundmodule und abschaltbare Module

Stand 1. Januar 2027, von Nico bestätigt. OpenHockey besteht aus Modulen. Ein paar davon braucht jeder Verein, sie sind immer an. Alle anderen schaltet jeder Verein unter **Verwaltung → Module** selbst an oder aus.

## Grundmodule

| Modul | Warum kein Verein ohne auskommt |
|---|---|
| Personen, Rollen und Anmeldung | Ohne Konto und Rolle gibt es keinen Zugang und keine Rechte. |
| Teams, Athleten und Saison | Alle anderen Module beziehen sich auf Teams und Athleten. |
| Termine und Zusagen | Der Zweck von OpenHockey: Wer kommt wann? Dazu Ausfallmeldung, Kalender und Erinnerungen. |
| Benachrichtigungen | Einladungen und Absagen müssen ankommen. |
| Datenschutz und Protokoll | Einwilligung, Auskunft, Löschen und Nachweise sind Pflicht, nicht Wahl. |
| Werte und Messungen | Gemeinsame Grundlage für Spiele, Tests und Körpermaße. |

## Was ein Grundmodul ist

Ein Modul ist nur dann Grundmodul (`always` in `packages/shared/src/modules.ts`), wenn mindestens eins davon gilt:

1. Ohne das Modul kann sich niemand anmelden oder kein Training zusagen.
2. Ein anderes Modul aus einem anderen Bereich braucht seine Daten.
3. Der Verein ist rechtlich dazu verpflichtet.

Alles andere ist abschaltbar. Hängt es fachlich an genau einem Modul, ist es dessen Untermodul (`parent`).

## Bis 0.13.0 fest eingebaut, jetzt abschaltbar

Standard ist an, für bestehende Vereine ändert sich nichts.

| Modul | Hauptmodul | Ist es aus |
|---|---|---|
| Helferdienste | Termine und Zusagen | Kein Abschnitt am Termin, keine freien Dienste auf „Heute“, keine Erinnerungen und Hinweise dazu, kein CSV-Import. Gruppen sehen Termine nicht mehr allein wegen eines Dienstes. |
| Fahrgemeinschaften | Termine und Zusagen | Kein Abschnitt am Termin, keine Hinweise dazu. |
| Teamwechsel | Teams, Athleten und Saison | Keine Anträge. Kaderverantwortliche ändern den Kader direkt in den Stammdaten. |

Ausschalten löscht nichts. Tritt jemand aus oder löscht sein Konto, gibt OpenHockey auch in ausgeschalteten Modulen künftige Dienste und Fahrten frei, nur ohne Mail. Auskunft und Löschen arbeiten immer über alle Module.
