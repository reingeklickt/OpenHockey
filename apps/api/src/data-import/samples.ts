/** Beispielzeilen der Vorlagen von „Daten importieren“, alles erfunden. Reihenfolge wie die Spalten in kinds.ts. */
export const SAMPLES = {
  teams: [["2026/27", "01.08.2026", "31.07.2027", "01.06.2026", "31.08.2026", "U15", "U15", "Nachwuchs"]],
  venues: [["Nordhalle", "eis", "Am Eisweiher 1, 00000 Talsee"], ["Südhalle", "eis", "Am Eisweiher 3, 00000 Talsee"]],
  "ice-times": [["Nordhalle", "U15", "2026/27", "Montag", "17:00", "18:15", "", "", ""]],
  players: [["Mia", "Beispiel", "14.03.2013", "2026/27", "U15", "17", "Sturm", "links", "stamm", "", "", "", "Jana Beispiel", "jana@beispiel.test", "", ""]],
  staff: [["Kim Beispiel", "kim@beispiel.test", "2026/27", "U15", "Cheftrainer", "Torwarttrainer", "", "", "Trainerlizenz B", "31.12.2027", "Erste-Hilfe-Kurs", "30.06.2028", "", ""]],
  transfers: [["Mia", "Beispiel", "14.03.2013", "Zugang", "EHC Musterberg", "15.07.2026", "Freigabe liegt vor"], ["Ben", "Muster", "02.09.2009", "Abgang", "SC Wolkenstadt", "10.08.2026", ""]],
  passes: [["Mia", "Beispiel", "14.03.2013", "Eishockeyverband Musterland", "0012345", "01.08.2026", "31.07.2028"], ["Ben", "Muster", "02.09.2009", "Eishockeyverband Musterland", "0012346", "", ""]],
  trainings: [["2026/27", "U15", "05.10.2026", "17:00", "18:15", "Nordhalle", "", "19", "24"], ["2026/27", "U15", "12.10.2026", "17:00", "18:15", "Nordhalle", "Video-Einheit danach", "", ""]],
  games: [["2026/27", "U15", "19.09.2026", "14:00", "16:30", "EHC Musterberg", "heim", "Nordhalle", "Schüler-Landesliga", "Liga", "4", "2", "", "SL-101"], ["2026/27", "U15", "13.03.2027", "14:00", "16:30", "SC Wolkenstadt", "auswärts", "", "Schüler-Landesliga", "Liga", "", "", "", "SL-184"]],
  duties: [["2026/27", "U15", "19.09.2026", "14:00", "Kampfgericht", "2", "", "jana@beispiel.test|kim@beispiel.test"], ["2026/27", "U15", "19.09.2026", "14:00", "Kiosk", "2", "Kuchenspenden gern gesehen", ""]],
  tests: [["2026/27", "U15", "25.08.2026", "Leistungstest Saisonbeginn", "Mia", "Beispiel", "14.03.2013", "test_sprint_30", "1", "5,21"], ["2026/27", "U15", "25.08.2026", "Leistungstest Saisonbeginn", "Mia", "Beispiel", "14.03.2013", "test_sprint_30", "2", "5,18"]],
  members: [
    ["1001", "Mia", "Beispiel", "14.03.2013", "weiblich", "Eisweg 4", "00000", "Talsee", "DE", "", "+49 000 1234567", "Aktiv", "01.09.2019", "", "Eishockey", "Beispiel", ""],
    ["", "Jana", "Beispiel", "02.06.1984", "weiblich", "Eisweg 4", "00000", "Talsee", "DE", "jana@beispiel.test", "", "Passiv", "01.09.2019", "", "", "Beispiel", "Spender"],
  ],
  exercises: [["Passen im Dreieck", "Drei Athleten, feste Abstände, Pass und nachlaufen.", "10", "Passen|Technik"]],
  plans: [
    ["Technik und Passen", "", "", "", "", "", "Vorlage für alle Teams", "", "Passen im Dreieck", "10", ""],
    ["Einheit der Woche", "2026/27", "U15", "12.10.2026", "17:00", "", "", "ja", "Passen im Dreieck", "10", "Tempo hochhalten"],
    ["Schuss und Antritt", "2026/27", "U15", "12.10.2026", "17:00", "Mia Beispiel", "Dreimal pro Woche zu Hause", "ja", "Schuss auf der Platte", "15", ""],
  ],
} satisfies Record<string, readonly (readonly string[])[]>;
