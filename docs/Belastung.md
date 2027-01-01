# Belastung und Ruhepuls: Rechenweg und Grenzen

Was OpenHockey aus Anstrengung und Minuten rechnet, wann es bewusst nichts anzeigt und warum. Rechenweg: `packages/shared/src/load.ts`.

## Drei Arten von Tagen

| Tag | Bedeutung | In der Rechnung |
| --- | --- | --- |
| erfasst | mindestens eine Einheit mit Anstrengung × Minuten (Fragebogen, Datei, Anbieterkonto) | Summe des Tages |
| Ruhetag | Athleten oder Eltern haben bestätigt, dass es keinen Sport gab, oder eine Einheit mit Belastung 0 | 0 |
| ohne Angabe | niemand hat geantwortet oder bestätigt | fehlt, zählt **nicht** als 0 |

Ruhetage bestätigen Athleten oder Eltern unter **Mein Konto → Wellness und Belastung → Ruhetage eintragen**, für die letzten vier Wochen ohne den laufenden Tag. Tage mit Training oder Spiel sind dort gekennzeichnet, weil an ihnen eher eine Antwort fehlt. Der Trainerstab sieht, wie viele Tage erfasst sind, kann aber keine Ruhetage setzen. In den Übersichten heißt die Zahl „Tage mit Belastung 0“, weil sie bestätigte Ruhetage und Einheiten mit Belastung 0 zusammenzählt (#394). Gespeichert wird ein Messwert „Belastung der Einheit = 0“; für Einwilligung, Widerruf und Löschfrist gilt dasselbe wie für alle Belastungswerte.

## Wann es ein Verhältnis gibt

- Von den letzten 28 Tagen müssen mindestens 21 bekannt sein, von den letzten 7 mindestens 5. Sonst zeigt OpenHockey nur die Summe der letzten 7 Tage und wie viele Tage erfasst sind, kein Verhältnis und keinen Bereich.
- Der Trainerstab stellt die Mindestzahl je Team zwischen 14 und 28 ein; für die 7 Tage gilt derselbe Anteil.
- 21 von 28 ist eine Festlegung dieses Projekts, kein Wert aus einer Studie.

## Rechenweg

Akut (7 Tage) und chronisch (28 Tage) sind Mittelwerte **über die bekannten Tage**:

- **Einfacher Durchschnitt:** alle bekannten Tage des Zeitraums zählen gleich.
- **Gleitend gewichtet:** ein Tag, der `t` Tage zurückliegt, zählt mit `(1 − λ)^t`, `λ = 2 / (N + 1)` mit N = 7 bzw. 28, über höchstens 56 Tage. Geteilt wird durch die Summe der Gewichte der bekannten Tage.

Die übliche rekursive Form braucht einen Startwert und lückenlose Tage. Moussa und andere (2019) beschreiben beides als Schwäche und teilen deshalb durch die Summe der Gewichte vorhandener Tage; so rechnet OpenHockey auch. Ein Startwert entfällt, der erste Tag der Reihe hat kein besonderes Gewicht.

Fehlende Angaben werden nicht geschätzt und nicht durch Werte anderer Athleten ersetzt. Dass fehlende Angaben das Verhältnis verfälschen, zeigt eine Untersuchung von 2021 (Quelle unten). Deshalb bleibt sichtbar, was fehlt.

## Athleten in mehreren Teams

Methode, Grenzen und Mindestzahl legt jedes Team selbst fest. Gerechnet wird immer mit den Einstellungen **genau eines** Teams, sie werden nie gemischt (#319). Die Tageswerte selbst gehören zum Athleten und sind in jedem Team dieselben, auch Einheiten aus dem anderen Team zählen mit.

- **Teamansicht und „Heute im Team“:** die Einstellungen des gezeigten Teams.
- **Eigener Verlauf** (Mein Konto → Wellness und Belastung): Wer in mehreren Teams ist, wählt unter „Berechnen wie im Team“. Bei gleicher Wahl stehen dort dieselben Zahlen wie in der Teamansicht.
- **Ohne Wahl** gilt das Stammteam, sonst das Zweitteam, sonst das Team, in dem der Athlet Gast ist. Bei gleicher Art zählt die ältere Zuordnung.
- **Ohne Team** gilt die Voreinstellung: gleitend gewichtet, Grenzen 0,8, 1,3 und 1,5, mindestens 21 von 28 Tagen.

Überall steht dabei, nach welchem Team und welcher Methode gerechnet ist. API: `GET /players/:id/load?team=<Team-ID>`, die Antwort nennt in `context` Team und Einstellungen und in `teams` die wählbaren Teams. Der Trainerstab kann nur Teams wählen, deren Belastung er sehen darf.

## Grenzen

- Das Verhältnis ist **keine Vorhersage von Verletzungen**. Impellizzeri und andere (2020) sehen dafür keine tragfähige Grundlage und raten zur Vorsicht bei Empfehlungen daraus. Die Bereiche („mehr als sonst“) beschreiben nur den Unterschied zu den eigenen letzten Wochen.
- Die Grenzen 0,8, 1,3 und 1,5 sind Voreinstellungen und je Team änderbar, keine medizinischen Grenzwerte.
- Die 7 Tage stecken auch in den 28 Tagen, beide Zahlen hängen also zusammen.
- Anstrengung ist eine Selbstauskunft. Bei Kindern, die nicht selbst antworten, schätzen die Eltern.

## Ruhepuls

Ein niedrigerer Ruhepuls gilt in OpenHockey nicht als „besser“, weder bei den Vitalwerten noch bei Werten aus Uhr oder App. Buchheit (2014) beschreibt, dass dieselbe Veränderung je nach Trainingsphase Verschiedenes bedeuten kann und sich nur am einzelnen Sportler und im Zusammenhang deuten lässt. Deshalb:

- Der Verlauf steht ohne Farbe und ohne Urteil da.
- In der Tagesübersicht Wellness heißt eine deutliche Abweichung vom eigenen Mittel der letzten 28 Tage „ungewöhnlich“, nach oben wie nach unten.
- Messen möglichst morgens in Ruhe, immer in gleicher Haltung und zur gleichen Zeit. Beschwerden gehören zu einer Ärztin oder einem Arzt, nicht in diese Auswertung.

## Quellen

- Impellizzeri FM, McCall A, Ward P, Bornn L, Coutts AJ: Training Load and Its Role in Injury Prevention, Part 2: Conceptual and Methodologic Pitfalls. J Athl Train 2020;55(9):893–901. <https://pmc.ncbi.nlm.nih.gov/articles/PMC7534938>
- Moussa I, Leroy A, Sauliere G, Schipman J, Toussaint JF, Sedeaud A: Robust Exponential Decreasing Index (REDI): adaptive and robust method for computing cumulated workload. BMJ Open Sport Exerc Med 2019. <https://pmc.ncbi.nlm.nih.gov/articles/PMC6863659>
- Untersuchung zu fehlenden Angaben der Anstrengung, 2021 (PubMed 33971793). <https://pubmed.ncbi.nlm.nih.gov/33971793/>
- Buchheit M: Monitoring training status with HR measures: do all roads lead to Rome? Front Physiol 2014;5:73. <https://pmc.ncbi.nlm.nih.gov/articles/PMC3936188/>
